/** 프로젝트 증빙 모두 받기(?check=1 이면 받을 수 있는지만 답한다): 내가 볼 수 있는 페이먼트의 파일을 「P.NO 업체/종류_이름」으로 묶어 zip 하나로 준다. 받은 것은 「열람」으로 남긴다 */
import { crc32 } from "node:zlib";
import { requireUser } from "@/lib/session";
import { projectFor } from "@/lib/guards";
import { FormError, idOf } from "@/lib/form";
import { auditView } from "@/lib/audit";
import { logError } from "@/lib/log";
import { kstTodayDot } from "@/lib/dates";
import { disposition, plain, read } from "@/lib/fileHttp";
import { FILE_KEEP_YEARS, LATE_LABEL } from "@/lib/fileKinds";
import { openFile } from "@/lib/fileStore";
import { projectFiles } from "@/lib/repo/paymentFiles";
import { verOf } from "@/lib/ver";
import { uniqueNames, zipFits, zipStream, type ZipEntry } from "@/lib/zip";

export const dynamic = "force-dynamic";
/** 폴더·파일 이름에 쓸 수 없는 글자를 뺀다(끝의 점·빈칸도 윈도우가 받지 않는다) */
const safe = (s: string) => s.replace(/[\u0000-\u001f\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60).replace(/[. ]+$/, "");

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await requireUser();
  const p = await projectFor(me, idOf((await params).id));
  const files = await projectFiles(me, p);
  const names = uniqueNames(files.map((f) => `P.NO ${f.pay} ${safe(f.company)}`.trim() + `/${f.late ? `${LATE_LABEL}_` : ""}${f.kind}_${f.name}`));
  const entries: ZipEntry[] = files.map((f, i) => ({
    name: names[i], bytes: f.gone ? 0 : f.bytes, crc32: f.crc32,
    open: async () => (f.gone ? null : ((await openFile(f.key, req.signal)) as unknown as AsyncIterable<Uint8Array> | null)),
  }));
  // 받기 시작한 뒤에는 안내할 수 없으므로 먼저 크기를 본다
  const problem = !files.length ? "받을 증빙이 없습니다." : !zipFits(entries) ? "증빙이 너무 많아 한 번에 받을 수 없습니다(압축 파일 한 개는 4GB까지). 페이먼트 화면에서 나눠 받아 주세요." : "";
  if (new URL(req.url).searchParams.get("check"))
    return read(async () => {
      if (problem) throw new FormError(problem);
      return {};
    });
  if (problem) return plain(problem, 400);
  const missing = (list: string[]): ZipEntry | null => {
    if (!list.length) return null;
    // 메모장이 한글을 바로 읽게 BOM 을 붙인다
    const b = Buffer.from(`\ufeff아래 파일은 담지 못했습니다. 보관 기간(${FILE_KEEP_YEARS}년)이 지났거나 파일을 찾을 수 없습니다.\r\n\r\n${list.join("\r\n")}\r\n`, "utf8");
    return { name: "담지 못한 파일.txt", bytes: b.length, crc32: crc32(b), open: async () => (async function* () { yield b; })() };
  };
  const it = zipStream(entries, missing);
  const body = new ReadableStream<Uint8Array>({
    async pull(c) {
      try {
        const r = await it.next();
        if (r.done) c.close();
        else c.enqueue(r.value);
      } catch (e) {
        logError("files", "증빙 한 번에 받기가 도중에 멈춤", e);
        c.error(e);
      }
    },
    cancel: async () => void (await it.return(undefined)),
  });
  // 10분 안에 같은 글이면 한 번만 적는다(auditView). 그사이 증빙이 바뀌었으면 다른 것을 받은 것이라 따로 남게 목록의 지문을 함께 적는다
  const gone = files.filter((f) => f.gone).length, mark = verOf({ list: files.map((f) => `${f.id}:${f.kind}:${f.gone}`).join() }, ["list"]).slice(0, 8);
  await auditView(me, { kind: "payment", pro: p.pro_num, title: p.project_name ?? "", note: `증빙 모두 받기 요청: 담는 것 ${files.length - gone}개${gone ? `, 보관 기간이 지나 못 담는 것 ${gone}개` : ""} (목록 ${mark})` });
  return new Response(body, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": disposition("attachment", `증빙_${safe(p.project_name ?? "") || p.pro_num}_${kstTodayDot().replace(/\D/g, "")}.zip`),
      "Cache-Control": "private, no-store",
    },
  });
}
