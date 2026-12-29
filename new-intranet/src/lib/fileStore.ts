/**
 * 첨부 파일 내용을 두는 곳. 운영은 전용 버킷(FILE_BUCKET, deploy/setup-files.sh), 개발·시험은 폴더(FILE_DIR, 기본 .files).
 * 누가 볼 수 있는지는 여기서 보지 않는다(repo/paymentFiles.ts). 버킷은 공개하지 않고 늘 웹 서버를 거쳐 준다.
 */
import "server-only";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { FormError } from "./form";
import { gcpFetch, objectUrl, uploadUrl } from "./gcp";

const KEY = /^pay\/\d{4}\/[0-9a-f-]{36}$/;
const bucket = () => process.env.FILE_BUCKET || "";
const TIMEOUT = 25_000;

function localPath(key: string): string {
  if (process.env.K_SERVICE) throw new FormError("첨부 파일 저장소가 아직 준비되지 않았습니다. 관리팀에 문의해 주세요.");
  if (!KEY.test(key)) throw new Error("첨부 파일 이름이 올바르지 않습니다");
  return path.join(process.env.FILE_DIR || ".files", ...key.split("/"));
}

export async function putFile(key: string, data: Uint8Array, mime: string): Promise<void> {
  if (!bucket()) {
    const p = localPath(key);
    await fs.promises.mkdir(path.dirname(p), { recursive: true });
    await fs.promises.writeFile(p, data, { flag: "wx" });
    return;
  }
  const r = await gcpFetch(uploadUrl(bucket(), key, { ifGenerationMatch: "0" }), {
    method: "POST", headers: { "Content-Type": mime }, body: data as BodyInit, signal: AbortSignal.timeout(TIMEOUT),
  });
  if (!r.ok) throw new Error(`첨부 파일 저장 실패 ${r.status} ${(await r.text()).slice(0, 200)}`);
  await r.body?.cancel();
}

/**
 * 내용을 흘려보낸다. 없으면 null. 보관함이 답하지 않거나 보내다 멈추면 TIMEOUT 뒤 끊는다(받는 쪽이 느린 것은 세지 않는다: 다음 조각을 기다리는 동안만 잰다).
 * signal: 받는 화면이 닫혔으면 보관함에서 받는 것도 그만둔다
 */
export async function openFile(key: string, signal?: AbortSignal): Promise<ReadableStream<Uint8Array> | null> {
  if (!bucket()) {
    const p = localPath(key);
    if (!fs.existsSync(p)) return null;
    return Readable.toWeb(fs.createReadStream(p)) as ReadableStream<Uint8Array>;
  }
  const stop = new AbortController();
  const timed = async <T>(p: Promise<T>): Promise<T> => {
    const t = setTimeout(() => stop.abort(new Error("보관함이 답하지 않음")), TIMEOUT);
    return p.finally(() => clearTimeout(t));
  };
  const r = await timed(gcpFetch(`${objectUrl(bucket(), key)}?alt=media`, { signal: AbortSignal.any([stop.signal, ...(signal ? [signal] : [])]) }));
  if (!r.ok || !r.body) await r.body?.cancel();
  if (r.status === 404) return null;
  if (!r.ok || !r.body) throw new Error(`첨부 파일 읽기 실패 ${r.status}`);
  const from = r.body.getReader();
  return new ReadableStream<Uint8Array>({
    async pull(c) {
      const x = await timed(from.read());
      if (x.done) c.close();
      else c.enqueue(x.value);
    },
    cancel: (why) => from.cancel(why),
  }, { highWaterMark: 0 });
}

/** 내용이 있는가(받지 않고 묻기만) */
export async function hasFile(key: string): Promise<boolean> {
  if (!bucket()) return fs.existsSync(localPath(key));
  const r = await gcpFetch(objectUrl(bucket(), key), { signal: AbortSignal.timeout(TIMEOUT) });
  await r.body?.cancel();
  if (!r.ok && r.status !== 404) throw new Error(`첨부 파일 확인 실패 ${r.status}`);
  return r.ok;
}

/** 지운다. 이미 없으면 지운 것으로 본다 */
export async function removeFile(key: string): Promise<void> {
  if (!bucket()) return fs.promises.rm(localPath(key), { force: true });
  const r = await gcpFetch(objectUrl(bucket(), key), { method: "DELETE", signal: AbortSignal.timeout(TIMEOUT) });
  if (!r.ok && r.status !== 404) throw new Error(`첨부 파일 삭제 실패 ${r.status}`);
  await r.body?.cancel();
}
