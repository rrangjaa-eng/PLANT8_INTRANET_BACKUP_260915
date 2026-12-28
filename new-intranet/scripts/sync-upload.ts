/**
 * 옛 EC2가 주기 덤프를 올리는 받는 곳(Cloud Run 서비스 plant8-intranet-sync-upload).
 * 이 GCP 조직은 서비스 계정 키(HMAC 포함) 만들기를 막아 두어서, EC2는 키 대신 긴 무작위 토큰으로 여기에 올리고
 * 이 서비스가 자기 계정(버킷 sync/ 새 파일 만들기만 가능)으로 버킷에 쓴다.
 *   POST /upload?name=<YYYYMMDDTHHMMSSZ>.sql.gz|.fp.txt   Authorization: Bearer <토큰>
 * 이름 형식이 아니거나, 이미 있는 이름이거나, 30MB를 넘으면 거절한다. 덮어쓰기·읽기·삭제는 할 수 없다.
 * 필요 환경 변수: BUCKET UPLOAD_TOKEN (PORT는 Cloud Run이 줌)
 */
import http from "node:http";
import crypto from "node:crypto";
import { NOINDEX } from "../src/lib/noindex";
import { logError } from "../src/lib/log";

const STORAGE = process.env.STORAGE_BASE || "https://storage.googleapis.com";
const METADATA = process.env.METADATA_BASE || "http://metadata.google.internal";
const MAX = 30 * 1024 * 1024;
const NAME = /^\d{8}T\d{6}Z\.(sql\.gz|fp\.txt)$/;

async function token() {
  if (process.env.GCP_TOKEN) return process.env.GCP_TOKEN;
  const r = await fetch(`${METADATA}/computeMetadata/v1/instance/service-accounts/default/token`, {
    headers: { "Metadata-Flavor": "Google" },
  });
  if (!r.ok) throw new Error(`토큰 실패 ${r.status}`);
  return ((await r.json()) as { access_token: string }).access_token;
}

export function authorized(header: string | undefined, expected: string) {
  if (!expected || expected.length < 32) return false;
  const got = Buffer.from((header || "").replace(/^Bearer\s+/i, "").trim());
  const want = Buffer.from(expected.trim());
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

export function handler(bucket: string, expected: string) {
  return async (req: http.IncomingMessage, res: http.ServerResponse) => {
    const send = (code: number, msg: string) => {
      res.writeHead(code, { "Content-Type": "text/plain; charset=utf-8", "X-Robots-Tag": NOINDEX });
      res.end(msg + "\n");
    };
    try {
      const url = new URL(req.url || "/", "http://x");
      if (req.method !== "POST" || url.pathname !== "/upload") return send(404, "not found");
      if (!authorized(req.headers.authorization, expected)) {
        // 토큰을 달고 왔는데 틀리면 예전 서버의 토큰이 이 서비스와 어긋난 것이다(토큰을 바꾸고 EC2 에 다시 붙여 넣지 않은 때 등).
        // 그대로 두면 예전 인트라넷 자료가 더는 오지 않는데 아무도 모른다 → 오류로 남겨 서버 오류 경보(deploy/alerts/server-errors.json)가 알린다.
        // 토큰 없이 온 것은 주소를 훑는 낯선 요청이라 오류로 남기지 않는다(경보가 잦아져 진짜 경보를 덮지 않게). 받은 토큰 글자는 적지 않는다
        if ((req.headers.authorization || "").trim()) logError("upload", "토큰이 맞지 않아 올리기를 거절함(예전 인트라넷의 업로드 토큰이 바뀌었는지 docs/operations.md 「예전 인트라넷 자료가 안 올 때」)");
        else console.log("토큰 없는 올리기 요청을 거절함");
        return send(401, "unauthorized");
      }
      const name = url.searchParams.get("name") || "";
      if (!NAME.test(name)) return send(400, "bad name");
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const c of req) {
        size += (c as Buffer).length;
        if (size > MAX) return send(413, "too large");
        chunks.push(c as Buffer);
      }
      const q = new URLSearchParams({ uploadType: "media", name: `sync/${name}`, ifGenerationMatch: "0" });
      const r = await fetch(`${STORAGE}/upload/storage/v1/b/${bucket}/o?${q}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${await token()}`, "Content-Type": "application/octet-stream" },
        body: Buffer.concat(chunks),
      });
      if (r.status === 412) return send(409, "exists");
      if (!r.ok) {
        logError("upload", `버킷 쓰기 실패 ${r.status}`, undefined, { detail: (await r.text()).slice(0, 300) });
        return send(502, "storage error");
      }
      console.log(`받음 sync/${name} ${size}B`);
      return send(200, "ok");
    } catch (e) {
      logError("upload", "받기 실패", e);
      return send(500, "error");
    }
  };
}

if (require.main === module) {
  const bucket = process.env.BUCKET || "";
  const expected = process.env.UPLOAD_TOKEN || "";
  if (!bucket || expected.length < 32) {
    logError("upload", "BUCKET, UPLOAD_TOKEN(32자 이상)이 필요합니다");
    process.exit(1);
  }
  http.createServer(handler(bucket, expected)).listen(Number(process.env.PORT || 8080));
}
