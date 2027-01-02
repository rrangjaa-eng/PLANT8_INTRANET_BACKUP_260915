/**
 * 압축하지 않고 묶기만 하는 zip 을 흘려보낸다(증빙은 이미 줄어든 PDF·사진이라 압축해도 작아지지 않는다). 글로 된 내용은 미리 줄여(deflateRaw) full 과 함께 넘긴다.
 * 크기와 crc32 를 미리 알고 있으므로(app_file) 파일을 메모리에 다 올리지 않는다. 이름은 UTF-8(한글 이름이 깨지지 않게 표시를 켠다).
 * 내용이 적어 둔 크기와 다르면 도중에 멈춘다: 깨진 zip 을 온전한 것처럼 주지 않는다.
 */
export type ZipEntry = { name: string; bytes: number; crc32: number; /** 줄여서 담은 것이면 줄이기 전 크기(crc32 도 줄이기 전 내용의 것) */ full?: number; /** null 이면 내용이 없는 것 → 건너뛴다 */ open: () => Promise<AsyncIterable<Uint8Array> | null> };
const UTF8 = 0x0800, DEFLATE = 8;
/** 1980-01-01: 파일 시각은 쓰지 않는다 */
const DOS_DATE = 0x0021;
export const ZIP_MAX = 0xffffffff;

const head = (e: ZipEntry, name: Buffer) => {
  const b = Buffer.alloc(30);
  b.writeUInt32LE(0x04034b50, 0);
  b.writeUInt16LE(20, 4);
  b.writeUInt16LE(UTF8, 6);
  b.writeUInt16LE(e.full === undefined ? 0 : DEFLATE, 8);
  b.writeUInt16LE(DOS_DATE, 12);
  b.writeUInt32LE(e.crc32 >>> 0, 14);
  b.writeUInt32LE(e.bytes, 18);
  b.writeUInt32LE(e.full ?? e.bytes, 22);
  b.writeUInt16LE(name.length, 26);
  return Buffer.concat([b, name]);
};
const central = (e: ZipEntry, name: Buffer, at: number) => {
  const b = Buffer.alloc(46);
  b.writeUInt32LE(0x02014b50, 0);
  b.writeUInt16LE(20, 4);
  b.writeUInt16LE(20, 6);
  b.writeUInt16LE(UTF8, 8);
  b.writeUInt16LE(e.full === undefined ? 0 : DEFLATE, 10);
  b.writeUInt16LE(DOS_DATE, 14);
  b.writeUInt32LE(e.crc32 >>> 0, 16);
  b.writeUInt32LE(e.bytes, 20);
  b.writeUInt32LE(e.full ?? e.bytes, 24);
  b.writeUInt16LE(name.length, 28);
  b.writeUInt32LE(at, 42);
  return Buffer.concat([b, name]);
};

/** 이 형식(ZIP64 아님)에 다 들어가는가: 파일 수와 전체 크기. 마지막 안내 글의 자리를 남긴다 */
export const zipFits = (list: Pick<ZipEntry, "name" | "bytes">[]) =>
  list.length < 0xffff && list.reduce((n, e) => n + e.bytes + 76 + 3 * Buffer.byteLength(e.name), 100_000) <= ZIP_MAX;

/** last: 다 돈 뒤 마지막에 붙일 파일(빠진 파일 안내). 없으면 null */
export async function* zipStream(list: ZipEntry[], last: (missing: string[]) => ZipEntry | null): AsyncGenerator<Uint8Array> {
  const dir: Buffer[] = [], missing: string[] = [];
  let at = 0;
  async function* put(e: ZipEntry, body: AsyncIterable<Uint8Array>) {
    const name = Buffer.from(e.name, "utf8"), h = head(e, name);
    if (at + h.length + e.bytes > ZIP_MAX) throw new Error("압축 파일이 4GB를 넘습니다");
    dir.push(central(e, name, at));
    yield h;
    let n = 0;
    for await (const c of body) {
      n += c.length;
      if (n > e.bytes) break;
      yield c;
    }
    if (n !== e.bytes) throw new Error(`첨부 파일 크기가 기록과 다릅니다(${e.bytes} ≠ ${n})`);
    at += h.length + n;
  }
  for (const e of list) {
    const body = await e.open();
    if (body) yield* put(e, body);
    else missing.push(e.name);
  }
  const tail = last(missing);
  const body = tail && (await tail.open());
  if (tail && body) yield* put(tail, body);
  const cd = Buffer.concat(dir), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(dir.length, 8);
  end.writeUInt16LE(dir.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(at, 16);
  yield cd;
  yield end;
}

/** 파일 이름 하나의 길이(UTF-8 바이트). 리눅스·맥은 255바이트, 윈도우는 폴더까지 260자라 둘 다 넉넉히 들어가게 한글 50자쯤에서 자른다 */
const NAME_BYTES = 160;
const clip = (s: string, max: number) => {
  let out = "", n = 0;
  for (const ch of s) {
    n += Buffer.byteLength(ch);
    if (n > max) break;
    out += ch;
  }
  return out.trimEnd();
};
/** 긴 이름은 자르고(확장자는 남긴다), 이름이 겹치면 (2), (3)을 붙인다. 대소문자만 다른 이름도 윈도우에서는 겹친다 */
export function uniqueNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((n) => {
    const cut = n.lastIndexOf("/") + 1, dir = n.slice(0, cut), dot = n.lastIndexOf(".");
    const stem = n.slice(cut, dot > cut ? dot : undefined), ext = n.slice(cut + stem.length);
    const at = (tail: string) => dir + clip(stem, NAME_BYTES - Buffer.byteLength(tail + ext)) + tail + ext;
    let out = at("");
    for (let i = 2; used.has(out.toLowerCase()); i++) out = at(` (${i})`);
    used.add(out.toLowerCase());
    return out;
  });
}
