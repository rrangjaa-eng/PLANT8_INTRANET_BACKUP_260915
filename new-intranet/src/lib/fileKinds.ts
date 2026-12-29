/** 첨부 파일 규칙 한 곳. 화면(브라우저)과 서버가 함께 쓴다. */
import type { Account } from "./bankAccount";

/** 올린 날부터 보관하는 햇수. 지나면 내용만 지우고 이름은 남긴다. 버킷 수명 규칙(deploy/config.env FILE_DELETE_DAYS)은 이보다 길어야 한다(tests/file-bucket.test.ts) */
export const FILE_KEEP_YEARS = 7;
/** 페이먼트에서 떨어진 파일(제외·페이먼트 삭제·저장하지 않은 것)을 지우기까지의 날수. DB 자동 백업(30일)보다 길어야 되살린 DB의 첨부가 열린다 */
export const UNLINKED_KEEP_DAYS = 35;
/** 내용을 지운 뒤 버킷에서 되살릴 수 있는 날수(deploy/config.env FILE_SOFT_DELETE_DAYS 와 같다, tests/file-bucket.test.ts). 그동안은 떨어진 파일의 이름과 버킷 안 위치를 남긴다 */
export const RESTORE_DAYS = 30;
/**
 * 한 개 크기 한도(12-28 사용자 지시로 알맞게 정함). 휴대폰 사진은 줄인 뒤 1MB 안팎, 못 줄인 원본도 보통 10MB 아래, 컬러 스캔 PDF는 한 장 1MB 안팎이라 10장쯤까지 들어간다.
 * 웹 서버 메모리가 512MB라 여러 명이 함께 올려도 버티는 크기이기도 하다(받는 동안 파일의 두 배쯤 쓴다).
 */
export const MAX_FILE_MB = 10;
export const MAX_FILE_BYTES = MAX_FILE_MB * 1024 * 1024;
/** 저장하기 전 페이먼트에 올려 둘 수 있는 파일 수(12-28 사용자 결정) */
export const MAX_DRAFT_FILES = 10;
/** 저장한 페이먼트 한 건에 붙일 수 있는 파일 수. 승인 뒤에는 제외할 수 없어 추가할 자리를 더 둔다 */
export const MAX_FILES = 20;
export const FILE_NAME_MAX = 200;

export const FILE_KINDS = ["견적서", "세금계산서", "영수증", "통장 사본", "사업자등록증", "계약서", "기타"] as const;
export type FileKind = (typeof FILE_KINDS)[number];
export const isFileKind = (v: unknown): v is FileKind => (FILE_KINDS as readonly unknown[]).includes(v);

const GUESS: [RegExp, FileKind][] = [
  [/견적|estimate|quot/i, "견적서"],
  [/사업자|등록증/i, "사업자등록증"],
  [/세금|계산서|invoice/i, "세금계산서"],
  [/영수|receipt|거래명세|카드전표/i, "영수증"],
  [/통장|계좌|bank/i, "통장 사본"],
  [/계약|contract/i, "계약서"],
];
/** 파일 이름으로 짐작한 증빙 종류. 짐작이 안 되면 「기타」(화면에서 바꾼다) */
export const guessKind = (name: string): FileKind => GUESS.find(([re]) => re.test(name.normalize("NFC")))?.[1] ?? "기타";

export const FILE_MIMES = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" } as const;
export type FileMime = keyof typeof FILE_MIMES;
export const FILE_ACCEPT = Object.keys(FILE_MIMES).join(",");

/** 머리 바이트로 본 형식. 이름·보낸 형식은 바꿔 적을 수 있어 믿지 않는다. 받지 않는 형식이면 null */
export function sniffMime(b: Uint8Array): FileMime | null {
  const at = (i: number, ...v: number[]) => v.every((x, k) => b[i + k] === x);
  if (at(0, 0x25, 0x50, 0x44, 0x46, 0x2d)) return "application/pdf";
  if (at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  return null;
}
/** 아이폰 원본 사진(HEIC)인가. 받지 않지만 안내를 다르게 한다 */
export const isHeic = (b: Uint8Array) => /^ftyp(hei|hev|mif1|msf1)/.test(String.fromCharCode(...b.subarray(4, 12)));

/**
 * 그림이 여러 장 든 사진(움직이는 PNG·WebP, 아이폰 연속 사진)인가. 줄이면 첫 장만 남으므로 줄이지 않고 원본을 그대로 올린다.
 * PNG 는 사진 내용(IDAT)보다 앞에 acTL 조각이, WebP 는 VP8X 머리에 움직임 표시가 있다. 앞부분만 주어도 된다: 거기서 가리지 못하면 여러 장으로 본다(원본을 올리면 잃는 것이 없다)
 */
export function manyFrames(b: Uint8Array): boolean {
  const word = (i: number) => String.fromCharCode(...b.subarray(i, i + 4));
  const mime = sniffMime(b);
  if (mime === "image/webp") return word(12) === "VP8X" && (b[20] & 2) !== 0;
  if (mime !== "image/png") return /^(hevc|msf1)$/.test(word(8)) && word(4) === "ftyp";
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (let i = 8; i + 8 <= b.length; i += 12 + v.getUint32(i)) {
    if (word(i + 4) === "acTL") return true;
    if (word(i + 4) === "IDAT") return false;
  }
  return true;
}

export const BAD_TYPE = "PDF와 사진(JPG·PNG·WebP)만 첨부할 수 있습니다.";
export const HEIC_TYPE = "아이폰 원본 형식(HEIC) 사진은 이 브라우저에서 변환하지 못했습니다. 아이폰에서 바로 올리거나 JPG로 저장해 다시 첨부해 주세요.";
export const TOO_BIG = `파일 한 개는 ${MAX_FILE_MB}MB까지 첨부할 수 있습니다. 큰 PDF는 나누거나 스캔 해상도를 낮춰 다시 첨부해 주세요.`;
export const maxFiles = (saved: boolean) => (saved ? MAX_FILES : MAX_DRAFT_FILES);
export const tooMany = (saved: boolean) => `${saved ? "페이먼트 한 건에" : "페이먼트를 저장하기 전에는"} 파일을 ${maxFiles(saved)}개까지 첨부할 수 있습니다.`;

/** 저장할 파일 이름: 경로·제어 글자를 떼고, 확장자를 실제 형식에 맞춘다 */
export function cleanFileName(raw: string, mime: FileMime): string {
  const base = (raw.normalize("NFC").split(/[\\/]/).pop() ?? "").replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069<>:"|?*]/g, " ").replace(/[\u{10000}-\u{10ffff}]/gu, "").replace(/\s+/g, " ").trim();
  const ext = FILE_MIMES[mime];
  const stem = base.replace(/\.(pdf|jpe?g|png|webp|hei[cf])$/i, "").replace(/^\.+/, "") || "첨부";
  return `${[...stem].slice(0, FILE_NAME_MAX - 10).join("").trim()}.${ext}`.slice(0, FILE_NAME_MAX);
}

export const showBytes = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(n / 1024))}KB`);

/** 승인이 난 뒤 추가한 증빙의 표시(목록·바로 보기·「증빙 모두 받기」 파일 이름) */
export const LATE_LABEL = "승인 뒤 추가";

/** 화면에 넘기는 파일 한 개 */
export type FileView = { id: number; name: string; mime: string; bytes: number; kind: string; by: string; at: string; late: boolean; gone: boolean; /** 올리기 번호(FILE_TOKEN). 답을 못 받은 올리기가 이미 붙었는지 화면이 알아본다 */ token?: string };
/** 바로 보기에서 증빙 옆에 두는 지급 내용 */
export type PayFacts = { num: number; company: string; project: string; supply: string; tax: string; taxAmount: string; pay: string; /** bankAccount.shownAccount */ account: Account & { sure: boolean }; remark: string };
export type FilesReply = { ok: boolean; msg?: string; files?: FileView[]; facts?: PayFacts; /** 지금 제외·종류 바꾸기가 되는가 */ edit?: boolean; /** 결재 지문(PAYMENT_BODY) */ ver?: string; /** 화면을 연 뒤 승인이 나, 첨부하면 뺄 수 없다. 물어본 뒤 late=1 로 다시 보낸다 */ late?: boolean; /** 이미 취소한 번호다. 다시 올리려면 새 번호로 보낸다 */ closed?: boolean; /** 취소하려던 파일이 이미 붙어 있다 */ attached?: boolean; /** 답을 받지 못해 됐는지 알 수 없다(브라우저가 적는다). 같은 요청을 다시 보내도 두 번 되지 않는다(FILE_TOKEN) */ unknown?: boolean };
/** 화면에 보이는 증빙의 지문. 승인요청 때 함께 보내, 화면에서 본 것과 지금 붙은 것이 같은지 서버가 확인한다 */
export const filesSeen = (list: Pick<FileView, "id" | "kind" | "gone">[]) => list.length + ":" + [...list].sort((a, b) => a.id - b.id).map((f) => `${f.id}-${(FILE_KINDS as readonly string[]).indexOf(f.kind)}${f.gone ? "x" : ""}`).join(",");
/** 올리는 파일의 이름(encodeURIComponent). 주소에 실으면 접속 기록에 이름이 남는다 */
export const FILE_NAME_HEADER = "x-p8-name";
/** 파일을 고를 때마다 한 번 만드는 번호(onceToken.ts). 답을 못 받아 다시 올려도 서버가 같은 파일로 안다 */
export const FILE_TOKEN = "x-p8-token";
/** 다른 사이트가 로그인된 브라우저로 몰래 올리거나 지우지 못하게: 우리 화면만 붙이는 머리글(다른 사이트는 허락 없이 못 붙인다) */
export const FILE_HEADER = "x-p8-file";
