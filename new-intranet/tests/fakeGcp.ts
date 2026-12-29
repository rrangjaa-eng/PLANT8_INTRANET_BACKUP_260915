/**
 * 시험용 가짜 구글 클라우드: 버킷(Cloud Storage JSON API)과 Cloud SQL 관리 API 가운데 가져오기 작업(scripts/sync-job.ts)이 쓰는 것만.
 * 작업은 주소를 환경 변수(STORAGE_BASE·SQLADMIN_BASE)로 받으므로, 코드를 바꿔 끼우지 않고 실제 흐름 그대로 돌릴 수 있다.
 *   - 버킷: 목록(prefix)·읽기(alt=media)·올리기(uploadType=media)·지우기·버킷 안 복사(rewriteTo)
 *   - Cloud SQL: 가져오기(올린 SQL 을 로컬 시험 DB 에서 실행)·백업·작업 상태(늘 끝남). busy 를 켜면 가져오기가 409(다른 작업 진행 중)
 * 덤프는 mysqldump --databases 모양으로 만든다(legacyDump): 작업이 실제로 거르는 길(dumpGuard)을 그대로 지나게.
 */
import http from "node:http";
import zlib from "node:zlib";
import mysql from "mysql2/promise";
import { connectionOptions } from "@/lib/db";
import { isLegacyTable } from "@/lib/legacyTables";

export type FakeGcp = {
  url: string;
  objects: Map<string, Buffer>;
  /** true 면 Cloud SQL 가져오기가 409(다른 작업이 진행 중) */
  busy: boolean;
  /** 이만큼은 작업 상태를 물어도 503 으로 답한다(일은 돌고 있음) */
  flaky: number;
  /** 이만큼은 작업 상태를 물어도 아무 답도 하지 않는다 */
  silent: number;
  /** true 를 돌려주는 요청은 500 으로 실패한다(버킷 복사가 실패하는 때를 만든다) */
  fail: ((method: string, path: string) => boolean) | null;
  /** 받은 Cloud SQL 요청(가져오기 대상 DB·백업) */
  calls: string[];
  close: () => Promise<void>;
};

export async function startFakeGcp(): Promise<FakeGcp> {
  const fake: FakeGcp = { url: "", objects: new Map(), busy: false, flaky: 0, silent: 0, fail: null, calls: [], close: async () => {} };
  const run = async (sql: string) => {
    const c = await mysql.createConnection(connectionOptions({ database: undefined, multipleStatements: true }));
    try {
      await c.query(sql);
    } finally {
      await c.end();
    }
  };
  const srv = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", async () => {
      const send = (code: number, body: string | Buffer) => {
        res.statusCode = code;
        res.end(body);
      };
      try {
        const u = new URL(req.url || "/", "http://x");
        const body = Buffer.concat(chunks);
        let m: RegExpMatchArray | null;
        if (fake.fail?.(req.method || "", u.pathname)) return send(500, "fake gcp: 시험이 만든 실패");
        if (req.method === "GET" && /^\/storage\/v1\/b\/[^/]+\/o$/.test(u.pathname)) {
          const pre = u.searchParams.get("prefix") || "";
          return send(200, JSON.stringify({ items: [...fake.objects.keys()].filter((n) => n.startsWith(pre)).sort().map((name) => ({ name })) }));
        }
        if (req.method === "POST" && (m = u.pathname.match(/^\/storage\/v1\/b\/[^/]+\/o\/(.+)\/rewriteTo\/b\/[^/]+\/o\/(.+)$/))) {
          const from = fake.objects.get(decodeURIComponent(m[1]));
          if (!from) return send(404, "not found");
          fake.objects.set(decodeURIComponent(m[2]), from);
          return send(200, JSON.stringify({ done: true }));
        }
        if ((m = u.pathname.match(/^\/storage\/v1\/b\/[^/]+\/o\/(.+)$/))) {
          const name = decodeURIComponent(m[1]);
          if (req.method === "DELETE") return fake.objects.delete(name) ? send(204, "") : send(404, "not found");
          const v = fake.objects.get(name);
          return v ? send(200, v) : send(404, "not found");
        }
        if (req.method === "POST" && u.pathname.startsWith("/upload/storage/v1/b/")) {
          fake.objects.set(u.searchParams.get("name") || "", body);
          return send(200, "{}");
        }
        if (req.method === "POST" && u.pathname.endsWith("/import")) {
          const ctx = (JSON.parse(body.toString()) as { importContext: { uri: string; database: string } }).importContext;
          fake.calls.push(`import ${ctx.database}`);
          if (fake.busy) return send(409, "operation in progress");
          const obj = fake.objects.get(ctx.uri.replace(/^gs:\/\/[^/]+\//, ""));
          if (!obj) return send(404, "no dump");
          await run(zlib.gunzipSync(obj).toString("utf8"));
          return send(200, JSON.stringify({ name: "op-import" }));
        }
        if (req.method === "POST" && u.pathname.endsWith("/backupRuns")) {
          fake.calls.push("backup");
          return send(200, JSON.stringify({ name: "op-backup" }));
        }
        if (u.pathname.includes("/operations/") && fake.silent > 0) return void fake.silent--;
        // 일은 돌고 있는데 물어본 답만 실패하는 때(flaky 번)
        if (u.pathname.includes("/operations/") && fake.flaky > 0) return fake.flaky--, send(503, "<html>");
        if (u.pathname.includes("/operations/")) return send(200, JSON.stringify({ status: "DONE" }));
        send(500, `fake gcp: 모르는 요청 ${req.method} ${u.pathname}`);
      } catch (e) {
        send(500, String(e).slice(0, 500));
      }
    });
  });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  const addr = srv.address() as { port: number };
  fake.url = `http://127.0.0.1:${addr.port}`;
  fake.close = () => new Promise<void>((ok) => srv.close(() => ok()));
  return fake;
}

/** DB 의 옛 표(예전 인트라넷 표)를 mysqldump --databases 모양 SQL 로 떠서 gzip 으로 준다. 덤프 안의 DB 이름은 from */
export async function legacyDump(db: string, from: string): Promise<Buffer> {
  const c = await mysql.createConnection(connectionOptions({ database: db, dateStrings: true, supportBigNumbers: true, bigNumberStrings: true }));
  try {
    const out = [
      "/*!40101 SET NAMES utf8mb4 */;",
      "/*!40103 SET TIME_ZONE='+00:00' */;",
      "/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;",
      `CREATE DATABASE /*!32312 IF NOT EXISTS*/ \`${from}\` /*!40100 DEFAULT CHARACTER SET utf8mb4 */;`,
      `USE \`${from}\`;`,
    ];
    const [tables] = await c.query("SELECT TABLE_NAME n FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME", [db]);
    for (const { n } of tables as { n: string }[]) {
      if (!isLegacyTable(n)) continue;
      const [[ct]] = (await c.query(`SHOW CREATE TABLE \`${n}\``)) as unknown as [Record<string, string>[]];
      out.push(`DROP TABLE IF EXISTS \`${n}\`;`, `${ct["Create Table"]};`, `LOCK TABLES \`${n}\` WRITE;`);
      const [rows] = await c.query({ sql: `SELECT * FROM \`${n}\``, rowsAsArray: true });
      const all = rows as unknown[][];
      for (let i = 0; i < all.length; i += 200) {
        const vals = all.slice(i, i + 200).map((r) => `(${r.map((v) => (Buffer.isBuffer(v) ? (v.length ? `0x${v.toString("hex")}` : "''") : c.escape(v))).join(",")})`);
        out.push(`INSERT INTO \`${n}\` VALUES ${vals.join(",")};`);
      }
      out.push("UNLOCK TABLES;");
    }
    out.push("/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;");
    return zlib.gzipSync(Buffer.from(out.join("\n") + "\n", "utf8"));
  } finally {
    await c.end();
  }
}
