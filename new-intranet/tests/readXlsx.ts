/** 시험용: 받은 엑셀(xlsx)을 풀어 칸 값을 읽는다. 만드는 코드(lib/xlsx)와 따로, 파일 끝의 목차부터 읽고 crc 도 견준다 */
import { crc32, inflateRawSync } from "node:zlib";

export function unzip(b: Buffer): Record<string, string> {
  const end = b.lastIndexOf(Buffer.from("PK\u0005\u0006"));
  if (end < 0) throw new Error("zip 이 아닙니다");
  const out: Record<string, string> = {};
  for (let i = 0, at = b.readUInt32LE(end + 16); i < b.readUInt16LE(end + 10); i++) {
    const [how, crc, size, full] = [b.readUInt16LE(at + 10), b.readUInt32LE(at + 16), b.readUInt32LE(at + 20), b.readUInt32LE(at + 24)];
    const [n, extra, note, local] = [b.readUInt16LE(at + 28), b.readUInt16LE(at + 30), b.readUInt16LE(at + 32), b.readUInt32LE(at + 42)];
    const from = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28), raw = b.subarray(from, from + size);
    const data = how === 8 ? inflateRawSync(raw) : raw;
    if (data.length !== full || crc32(data) !== crc || b.readUInt16LE(local + 8) !== how) throw new Error("zip 의 목차와 내용이 다릅니다");
    out[b.toString("utf8", at + 46, at + 46 + n)] = data.toString("utf8");
    at += 46 + n + extra + note;
  }
  return out;
}

const text = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/_x([0-9a-fA-F]{4})_/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));

export type Xlsx = { files: Record<string, string>; sheet: string; rows: (string | number | null)[][]; style: Record<string, number>; formula: Record<string, string> };
export function readXlsx(b: Buffer): Xlsx {
  const files = unzip(b), sheet = files["xl/worksheets/sheet1.xml"], style: Xlsx["style"] = {}, formula: Xlsx["formula"] = {};
  const rows = [...sheet.matchAll(/<row [^>]*>(.*?)<\/row>/gs)].map((r) =>
    [...r[1].matchAll(/<c r="([A-Z]+\d+)" s="(\d+)"(?: t="(\w+)")?(?:\/>|>(.*?)<\/c>)/gs)].map(([, ref, s, t, body]) => {
      style[ref] = Number(s);
      const f = /<f>(.*?)<\/f>/s.exec(body ?? "")?.[1];
      if (f) formula[ref] = text(f);
      if (body === undefined) return null;
      const v = /<(?:v|t)(?: [^>]*)?>(.*?)<\/(?:v|t)>/s.exec(body)![1];
      return t ? text(v) : Number(v);
    }));
  return { files, sheet, rows, style, formula };
}
