/** 첨부 파일: 브라우저가 하는 일(사진 줄이기·주소 부르기) */
import { FILE_HEADER, FILE_MIMES, type FilesReply } from "./fileKinds";

/** 짧은 변을 이만큼까지 줄인다(긴 캡처 화면도 글자가 읽히게 긴 변이 아니라 짧은 변으로 잰다) */
const SHORT_SIDE = 1800;
/** 브라우저(아이폰)가 한 번에 그릴 수 있는 크기 */
const MAX_PIXELS = 16_000_000;
/** 이보다 작은 사진은 그대로 올린다 */
const SMALL = 700 * 1024;

/** 줄인 크기. 키우지는 않는다 */
export function shrinkSize(w: number, h: number): { w: number; h: number } {
  const k = Math.min(1, SHORT_SIDE / Math.min(w, h), Math.sqrt(MAX_PIXELS / (w * h)));
  return { w: Math.max(1, Math.floor(w * k)), h: Math.max(1, Math.floor(h * k)) };
}

/** 휴대폰 사진(5~10MB)을 글자가 읽히는 크기로 줄인다. PDF·작은 사진·읽지 못하는 파일은 그대로 넘겨 서버가 판단한다 */
export async function shrinkImage(file: File): Promise<Blob> {
  const known = file.type in FILE_MIMES;
  if (file.type === "application/pdf" || /\.pdf$/i.test(file.name) || (known && file.size <= SMALL)) return file;
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => null);
  if (!bmp) return file;
  try {
    const { w, h } = shrinkSize(bmp.width, bmp.height);
    const cv = document.createElement("canvas");
    cv.width = w;
    cv.height = h;
    const g = cv.getContext("2d");
    if (!g) return file;
    // 투명한 곳이 검게 나오지 않게
    g.fillStyle = "#fff";
    g.fillRect(0, 0, w, h);
    g.imageSmoothingQuality = "high";
    g.drawImage(bmp, 0, 0, w, h);
    const out = await new Promise<Blob | null>((ok) => cv.toBlob(ok, "image/jpeg", 0.82));
    return out && (!known || out.size < file.size) ? out : file;
  } finally {
    bmp.close();
  }
}

const OFFLINE = "연결이 끊겨 처리하지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.";
export async function callFiles(url: string, init?: RequestInit): Promise<FilesReply> {
  try {
    const r = await fetch(url, { ...init, headers: { ...(init?.headers ?? {}), [FILE_HEADER]: "1" }, cache: "no-store" });
    // 로그인이 끊기면 로그인 화면(HTML)이 온다
    if (r.redirected || !r.headers.get("content-type")?.includes("application/json"))
      return { ok: false, msg: r.redirected ? "로그인 시간이 지났습니다. 새 창에서 로그인한 뒤 다시 눌러 주세요." : "서버가 응답하지 않습니다. 잠시 뒤 다시 눌러 주세요." };
    return (await r.json()) as FilesReply;
  } catch {
    return { ok: false, msg: OFFLINE };
  }
}
