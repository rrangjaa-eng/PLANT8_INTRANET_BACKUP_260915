/** 회사 로고 규칙 한 곳(순수 함수, 화면과 서버가 함께 쓴다). 이미지는 app_logo 표, 설정 값(logo)에는 「번호:가로x세로」만 적는다. "" = 기본 로고 */
import { manyFrames, showBytes, sniffMime, type FileMime } from "./fileKinds";

/** 저장 동작이 한 번에 받는 크기(1MB, Next 기본값)보다 작아야 한다 */
export const LOGO_MAX_BYTES = 500 * 1024;
const MIN_SIDE = 32, MAX_SIDE = 5000;
/** 이보다 길쭉하면 위 띠에서 읽을 수 없는 크기가 된다 */
const MAX_RATIO = 12;
export const LOGO_ACCEPT = "image/png,image/jpeg,image/webp";
export const LOGO_BIG = `로고 파일은 ${showBytes(LOGO_MAX_BYTES)}까지 업로드할 수 있습니다. 이미지 크기를 줄여 다시 선택해 주세요.`;
/** SVG 는 안에 프로그램을 넣을 수 있어 받지 않는다 */
export const LOGO_TYPE = "로고는 PNG·JPG·WebP 이미지만 업로드할 수 있습니다.";
export const LOGO_BROKEN = "이미지로 열 수 없는 파일입니다. 다른 파일을 선택해 주세요.";

/** 다른 사람이 먼저 로고를 바꿔 저장을 받지 않을 때. 파일 칸은 다시 채울 수 없어 STALE_SAVE 의 「다시 채웠습니다」를 쓰지 않는다 */
export const LOGO_STALE = "이 화면을 연 뒤에 다른 사람이 로고를 변경하여 저장하지 않았습니다. 현재 로고를 확인하고, 변경하려면 다시 진행해 주세요.";

export type LogoKey = { hash: string; w: number; h: number };
export const logoKey = (k: LogoKey) => `${k.hash}:${k.w}x${k.h}`;
/** 설정 값 → 번호와 크기. 모양이 다르면 null(기본 로고) */
export function readLogoKey(v: string | undefined): LogoKey | null {
  const m = /^([0-9a-f]{16}):([1-9]\d{0,4})x([1-9]\d{0,4})$/.exec(v ?? "");
  return m && { hash: m[1], w: Number(m[2]), h: Number(m[3]) };
}
/** 변경 기록에 보이는 글. 크기가 같은 다른 로고로 바꿔도 전후가 달라 보이게 번호 앞자리를 적는다 */
export function logoText(v: string): string {
  const k = readLogoKey(v);
  return k ? `업로드한 로고 ${k.hash.slice(0, 6)} (${k.w}×${k.h})` : "기본 로고";
}

/** 머리 바이트에서 읽은 가로·세로. 읽지 못하면 null */
export function imageSize(b: Uint8Array): { w: number; h: number } | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const word = (i: number) => String.fromCharCode(...b.subarray(i, i + 4));
  const mime = sniffMime(b);
  if (mime === "image/png") return b.length >= 24 && word(12) === "IHDR" ? { w: v.getUint32(16), h: v.getUint32(20) } : null;
  if (mime === "image/webp") {
    if (b.length < 30) return null;
    if (word(12) === "VP8X") return { w: 1 + (v.getUint32(24, true) & 0xffffff), h: 1 + (v.getUint32(26, true) >>> 8) };
    if (word(12) === "VP8L") { const n = v.getUint32(21, true); return { w: 1 + (n & 0x3fff), h: 1 + ((n >>> 14) & 0x3fff) }; }
    return word(12) === "VP8 " ? { w: v.getUint16(26, true) & 0x3fff, h: v.getUint16(28, true) & 0x3fff } : null;
  }
  if (mime !== "image/jpeg") return null;
  for (let i = 2; i + 9 <= b.length && b[i] === 0xff; ) {
    const m = b[i + 1];
    if (m === 0xff) { i++; continue; } // 채움
    // 크기가 적힌 조각(SOF). C4·C8·CC 는 다른 뜻
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { w: v.getUint16(i + 7), h: v.getUint16(i + 5) };
    i += 2 + v.getUint16(i + 2);
  }
  return null;
}

/** 끝까지 있는 파일인가. 받다가 끊긴 파일은 머리만 멀쩡해 브라우저도 빈 그림으로 열어 버린다. 끝 표시 뒤에 다른 것이 붙은 파일은 받는다 */
function whole(b: Uint8Array, mime: FileMime): boolean {
  if (mime === "image/webp") return b.length >= 8 + new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(4, true);
  const end = mime === "image/png" ? [0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82] : [0xff, 0xd9];
  for (let i = b.length - end.length; i > 0; i--) if (end.every((x, k) => b[i + k] === x)) return true;
  return false;
}

/** 올린 파일 검사. 안 되면 안내 문구. 이름·보낸 형식은 믿지 않고 내용으로 본다 */
export function checkLogo(b: Uint8Array): { mime: FileMime; w: number; h: number } | string {
  if (b.length > LOGO_MAX_BYTES) return LOGO_BIG;
  const mime = sniffMime(b);
  if (!mime || !LOGO_ACCEPT.split(",").includes(mime)) return LOGO_TYPE;
  const at = imageSize(b);
  if (!at || !whole(b, mime)) return LOGO_BROKEN;
  if (mime !== "image/jpeg" && manyFrames(b)) return "움직이는 이미지는 로고로 사용할 수 없습니다. 다른 파일을 선택해 주세요.";
  const { w, h } = at;
  if (Math.min(w, h) < MIN_SIDE) return `로고 이미지가 너무 작습니다(${w}×${h}). 가로·세로가 모두 ${MIN_SIDE}픽셀 이상인 파일을 선택해 주세요.`;
  if (Math.max(w, h) > MAX_SIDE) return `로고 이미지가 너무 큽니다(${w}×${h}). 가로·세로가 모두 ${MAX_SIDE}픽셀 이하인 파일을 선택해 주세요.`;
  if (w > h * MAX_RATIO || h > w * 2) return `로고 이미지가 너무 길쭉합니다(${w}×${h}). 여백을 잘라 내거나 다른 파일을 선택해 주세요.`;
  return { mime, w, h };
}
