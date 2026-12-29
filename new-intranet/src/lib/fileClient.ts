/** 첨부 파일: 브라우저가 하는 일(사진 줄이기·주소 부르기·올리기) */
import { BAD_TYPE, FILE_HEADER, FILE_MIMES, FILE_NAME_HEADER, FILE_TOKEN, HEIC_TYPE, isHeic, manyFrames, MAX_FILE_BYTES, sniffMime, TOO_BIG, tooMany, type FilesReply } from "./fileKinds";
import { josa } from "./josa";
import { newOnceToken } from "./onceToken";

/** 짧은 변을 이만큼까지 줄인다(긴 캡처 화면도 글자가 읽히게 긴 변이 아니라 짧은 변으로 잰다) */
const SHORT_SIDE = 1800;
/** 브라우저(아이폰)가 한 번에 그릴 수 있는 크기 */
const MAX_PIXELS = 16_000_000;
/** 이보다 작은 사진은 그대로 올린다 */
const SMALL = 700 * 1024;
/** 형식과 여러 장인지를 가리는 데 읽는 앞부분 */
const HEAD = 1024 * 1024;

/** 줄인 크기. 키우지는 않는다 */
export function shrinkSize(w: number, h: number): { w: number; h: number } {
  const k = Math.min(1, SHORT_SIDE / Math.min(w, h), Math.sqrt(MAX_PIXELS / (w * h)));
  return { w: Math.max(1, Math.floor(w * k)), h: Math.max(1, Math.floor(h * k)) };
}

/** 투명한 곳이 있는 사진인가. 작게 그려 본다(휴대폰에서도 바로 끝나게) */
function seeThrough(bmp: ImageBitmap): boolean {
  const k = Math.min(1, 512 / Math.max(bmp.width, bmp.height));
  const cv = document.createElement("canvas");
  const w = (cv.width = Math.max(1, Math.round(bmp.width * k))), h = (cv.height = Math.max(1, Math.round(bmp.height * k)));
  const g = cv.getContext("2d");
  if (!g) return true;
  g.drawImage(bmp, 0, 0, w, h);
  const px = g.getImageData(0, 0, w, h).data;
  for (let i = 3; i < px.length; i += 4) if (px[i] < 250) return true;
  return false;
}

/**
 * 휴대폰 사진(5~10MB)을 글자가 읽히는 크기로 줄인다. PDF·작은 사진·읽지 못하는 파일은 그대로 넘겨 서버가 판단한다.
 * 줄이면 한 장만 남는다: 여러 장일 수 있는 것(움직이는 사진, GIF·TIFF 처럼 받지 않는 형식)은 말없이 첫 장만 올리지 않게 줄이지 않는다
 */
export async function shrinkImage(file: File): Promise<Blob> {
  const known = file.type in FILE_MIMES;
  if (file.type === "application/pdf" || /\.pdf$/i.test(file.name) || (known && file.size <= SMALL)) return file;
  const head = new Uint8Array(await file.slice(0, HEAD).arrayBuffer());
  if (!(sniffMime(head) || isHeic(head)) || manyFrames(head)) return file;
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => null);
  if (!bmp) return file;
  try {
    const { w, h } = shrinkSize(bmp.width, bmp.height);
    const cv = document.createElement("canvas");
    cv.width = w;
    cv.height = h;
    const g = cv.getContext("2d");
    if (!g) return file;
    // 투명한 곳이 있는 사진(글자만 오린 도장·서명)은 JPG 로 바꾸면 바탕색을 정해야 해, 흰 글자가 흰 바탕에 묻혀 사라진다: 원본을 두고, 한도를 넘을 때만 투명을 지키는 PNG 로 줄인다
    const clear = file.type !== "image/jpeg" && seeThrough(bmp);
    if (clear && known && file.size <= MAX_FILE_BYTES) return file;
    g.imageSmoothingQuality = "high";
    g.drawImage(bmp, 0, 0, w, h);
    const out = await new Promise<Blob | null>((ok) => cv.toBlob(ok, clear ? "image/png" : "image/jpeg", 0.82));
    return out && (!known || out.size < file.size) ? out : file;
  } finally {
    bmp.close();
  }
}

/** again: 파일을 고치지 않고 그대로 다시 해 볼 만한 실패(끊김·늦음·로그인·서버 바쁨). 형식·크기·개수 문제는 다시 해도 같다 */
export type CallReply = FilesReply & { again?: boolean };
/** 답을 기다리는 시간. 올리기는 느린 휴대폰 회선에서 10MB가 올라갈 만큼 */
const CALL_MS = 20_000;
export const UPLOAD_MS = 180_000;
/** 보내기 전에 파일을 읽고 사진을 줄이는 시간. 클라우드에만 있는 파일은 읽기가 끝나지 않기도 한다 */
export const PREPARE_MS = 60_000;
const OFFLINE = "연결이 끊겨 처리되었는지 확인하지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.";
const LATE = "서버 응답이 지연되어 중단했습니다. 잠시 뒤 다시 눌러 주세요.";
export const CANCELLED = "업로드를 취소했습니다.";
export const SLOW_FILE = "파일을 읽는 데 시간이 초과되어 중단했습니다. 클라우드에 있는 파일이면 기기에 내려받은 뒤 다시 올려 주세요.";
export const UNREADABLE = "폴더이거나 읽을 수 없는 파일입니다. 파일을 다시 선택해 첨부해 주세요.";

/** 우리 서버가 보낸 답인가를 보고 정한다. 믿을 답이 없으면(끊김·시간 넘김·취소·서버 오류 5xx) unknown: 됐을 수도 있다 */
export async function callFiles(url: string, init?: RequestInit, ms = CALL_MS): Promise<CallReply> {
  const ctl = new AbortController();
  const stop = () => ctl.abort();
  const timer = setTimeout(stop, ms);
  if (init?.signal?.aborted) stop();
  init?.signal?.addEventListener("abort", stop);
  try {
    const r = await fetch(url, { ...init, signal: ctl.signal, headers: { ...(init?.headers ?? {}), [FILE_HEADER]: "1" }, cache: "no-store" });
    // 로그인이 끊기면 로그인 화면(HTML)이 온다. 그때는 아무것도 하지 않은 것이 확실하다
    if (r.redirected)
      return new URL(r.url).pathname.startsWith("/login")
        ? { ok: false, msg: "로그인 시간이 지났습니다. 새 창에서 로그인한 뒤 다시 눌러 주세요.", again: true }
        : { ok: false, msg: "볼 수 없거나 삭제된 자료입니다. 화면을 새로 불러와 확인해 주세요." };
    const busy = r.status >= 500 || r.status === 408 || r.status === 429;
    if (!r.headers.get("content-type")?.includes("application/json"))
      return busy || r.ok
        ? { ok: false, msg: "서버가 응답하지 않습니다. 잠시 뒤 다시 눌러 주세요.", unknown: true, again: true }
        : { ok: false, msg: "서버가 요청을 받지 않았습니다. 화면을 새로 불러와 다시 해 주세요." };
    const got = (await r.json()) as FilesReply;
    // 우리 서버의 5xx 도 모름이다: DB가 저장을 마치고 답하려는 순간 끊겨도 「연결이 끊겼습니다」로 온다. 안 된 것이 확실한 것은 4xx 거절뿐
    return got.ok || !busy ? got : { ...got, unknown: true, again: true };
  } catch {
    return { ok: false, msg: init?.signal?.aborted ? CANCELLED : ctl.signal.aborted ? LATE : OFFLINE, unknown: true, again: true };
  } finally {
    clearTimeout(timer);
    init?.signal?.removeEventListener("abort", stop);
  }
}

/** 한도를 넘은 파일의 안내. 머리 바이트로 가른다: HEIC·받지 않는 형식에 「큰 PDF는 나누거나」라고 하지 않게 */
export const bigMsg = (head: Uint8Array) => (isHeic(head) ? HEIC_TYPE : sniffMime(head) ? TOO_BIG : BAD_TYPE);

/** 파일 읽기가 멈춰도(클라우드에만 있는 파일 등) 취소하면 바로 놓는다 */
const until = <T>(p: Promise<T>, signal: AbortSignal) =>
  new Promise<T>((ok, no) => {
    if (signal.aborted) return no(signal.reason);
    signal.addEventListener("abort", () => no(signal.reason), { once: true });
    p.then(ok, no);
  });

/** 파일 하나를 올린다. 보내기 전에 끝까지 읽어, 읽지 못한 것과 연결이 끊긴 것을 가른다. token 은 다시 올려도 같은 것 */
export async function sendFile(target: string, f: { file: File; name: string; token: string; lateOk?: boolean; /** 화면이 본 업체의 지문(paymentFiles.partyOf) */ party?: string }, stop: AbortSignal): Promise<CallReply> {
  let body: ArrayBuffer;
  const prep = new AbortController(), signal = prep.signal, end = () => prep.abort();
  const timer = setTimeout(end, PREPARE_MS);
  if (stop.aborted) end();
  stop.addEventListener("abort", end);
  try {
    const head = new Uint8Array(await until(f.file.slice(0, 12).arrayBuffer(), signal));
    const blob = await until(shrinkImage(f.file).catch(() => f.file), signal);
    if (blob.size > MAX_FILE_BYTES) return { ok: false, msg: bigMsg(head) };
    body = await until(blob.arrayBuffer(), signal);
  } catch {
    return stop.aborted ? { ok: false, msg: CANCELLED, again: true } : signal.aborted ? { ok: false, msg: SLOW_FILE, again: true } : { ok: false, msg: UNREADABLE };
  } finally {
    clearTimeout(timer);
    stop.removeEventListener("abort", end);
  }
  return callFiles(`/files?${target}${f.lateOk ? "&late=1" : ""}${f.party ? `&party=${f.party}` : ""}`, {
    method: "POST", body, signal: stop,
    headers: { "Content-Type": "application/octet-stream", [FILE_NAME_HEADER]: encodeURIComponent(f.name), [FILE_TOKEN]: f.token },
  }, UPLOAD_MS);
}

/** 올리지 못한 파일에 적어 둘 것. 한 번이라도 됐는지 모르게 끝났으면 다시 올리기가 다른 까닭으로 실패해도 「모름」으로 둔다: 지우기 전에 목록으로 확인한다 */
export const failedJob = (before: { unknown?: boolean }, r: CallReply) => ({
  error: r.msg || "첨부하지 못했습니다.", again: r.again || r.late || r.closed, late: r.late, unknown: !r.closed && (before.unknown || r.unknown),
  // 닫힌 번호로는 절대 붙지 않았고 붙지도 않는다: 다시 올리기는 새 번호로
  ...(r.closed ? { token: newOnceToken() } : {}),
});

/** 올리기를 서버에서도 취소한다. 답의 attached: 이미 붙어 있어 취소하지 못했다. 연결을 끊는 것만으로는 서버가 이미 받은 파일이 뒤늦게 붙는다. 화면을 떠나는 중에도 가게 keepalive */
export const cancelFile = (token: string) => callFiles("/files", { method: "DELETE", keepalive: true, headers: { [FILE_TOKEN]: token } });

/** 자리가 없을 때. 제외할 수 없는 화면(승인 뒤)에서는 제외하라고 하지 않는다 */
export const fullMsg = (canEdit: boolean) => `더 첨부할 수 없습니다.${canEdit ? " 필요 없는 증빙을 제외한 뒤 첨부해 주세요." : ""}`;
/** 고른 n개 가운데 다 넣지 못할 때의 안내. 다 들어가면 "" */
export const roomMsg = (saved: boolean, canEdit: boolean, room: number, n: number) =>
  n <= room ? "" : room <= 0 ? fullMsg(canEdit) : `${tooMany(saved)} ${n}개 가운데 ${room}개만 올립니다.`;
/** 승인 뒤 끌어다 놓기·붙여넣기의 물음: 잘못 놓아도 되돌릴 수 없어 파일 이름을 보이고 묻는다 */
export function askAdd(names: string[]): string {
  const some = names.slice(0, 5), more = names.length - some.length;
  return `${some.map((n) => `「${n}」`).join(", ")}${more ? ` 외 ${more}개를` : josa(some[some.length - 1] ?? "", "을를")} 증빙으로 첨부하시겠습니까?\n승인이 난 페이먼트라 첨부한 뒤에는 제외할 수 없습니다.`;
}
