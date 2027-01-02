/**
 * 표 하나짜리 엑셀(xlsx) 파일을 만든다: 초록 표 머리, 그 아래 합계 줄(둘 다 늘 보이게 고정), 선, 내용에 맞는 칸 폭.
 * 화면의 목록과 같은 차례(머리 → 합계 → 내용)이고, 칸을 맞추는 쪽도 화면과 같다(글 왼쪽, 금액 오른쪽, 번호·날짜·사람·상태 가운데).
 * 글자 칸은 늘 글자(형식 「텍스트」)로 적는다: 계좌번호의 앞 0이 남고, 「=」로 시작하는 글이 수식이 되지 않는다(엑셀에서 그 칸을 고쳐 적어도).
 */
import { pipeline } from "node:stream/promises";
import { crc32, createDeflateRaw } from "node:zlib";
import { zipStream, type ZipEntry } from "./zip";

/** l: 글(왼쪽), c: 번호·날짜·사람·상태(가운데), money: 금액, rate: 수익률(0.3 = 30%) */
export type XlsxCol = { name: string; kind: "l" | "c" | "money" | "rate" };
export type XlsxCell = string | number | null;
/** totals: 합계 줄에서 이 칸에 보일 것. 비우면 금액 칸은 모두 더하고 나머지 칸은 빈칸. rate 는 (앞 칸 − 뒤 칸) ÷ 앞 칸 */
export type XlsxSheet = { name: string; cols: XlsxCol[]; rows: XlsxCell[][]; rate?: { at: number; of: [number, number]; value: XlsxCell } };

/** 화면의 색(globals.css 의 --th·--th-fg·--th-line·--total·--total-fg·--ink). 같은지는 tests/xlsx.test.ts 가 본다 */
export const XLSX_COLORS = { th: "016f57", "th-fg": "ffffff", "th-line": "ced5d3", total: "e4f4ed", "total-fg": "262a28", ink: "171b1a" };

/** 엑셀 한 칸에 들어가는 글자 수의 끝. 넘으면 파일이 깨진 것으로 열린다 */
const CELL_MAX = 32_767;
/** 칸 폭의 끝(숫자 글자 수). 이보다 긴 글은 칸 안에서 줄을 바꾼다 */
const WIDE = 56, NARROW = 8;
const ROW_PT = 19.5, LINE_PT = 14;

/** XML 이 받지 않는 글자(제어 글자, 짝이 없는 반쪽 글자)는 빼고, 엑셀이 글자 번호로 읽는 _x0041_ 꼴은 글자 그대로 남게 한다 */
const esc = (s: string) =>
  s.slice(0, CELL_MAX).replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/\p{Cs}/gu, "")
    .replace(/_(?=x[0-9a-fA-F]{4}_)/g, "_x005F_").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** 0 → A, 26 → AA */
export const colName = (i: number): string => (i < 26 ? "" : colName(Math.floor(i / 26) - 1)) + String.fromCharCode(65 + (i % 26));

/** 글자의 폭(숫자 한 글자 = 1, 한글 = 2, 영문 대문자는 숫자보다 넓다) */
const widthOf = (s: string) => { let n = 0; for (const ch of s) n += ch >= "\u1100" ? 2 : (ch >= "A" && ch <= "Z") || ch === "@" || ch === "&" || ch === "%" ? 1.3 : 1; return n; };
const shown = (v: XlsxCell, kind: XlsxCol["kind"]) => (typeof v !== "number" ? (v ?? "") : kind === "money" ? v.toLocaleString("ko-KR") : kind === "rate" ? `${(v * 100).toFixed(2)}%` : String(v));
/** 칸 안에서 차지할 줄 수. 줄은 낱말에서 바뀌어 끝이 비므로, 줄이 바뀌는 글은 조금 좁게 셈한다(마지막 줄이 가려지지 않게) */
const linesOf = (s: string) => s.split("\n").reduce((n, x) => n + (widthOf(x) <= WIDE ? 1 : Math.ceil(widthOf(x) / (WIDE - 10))), 0);

const KINDS = ["l", "c", "money", "rate"] as const;
const ALIGN = { l: "left", c: "center", money: "right", rate: "right" };
/** 숫자 형식: 49 텍스트, 3 은 1,234, 10 은 0.00%, 1 은 0 */
const FORMAT = { l: 49, c: 49, money: 3, rate: 10 };
/** 칸 모양의 번호: 머리·합계·내용마다 네 가지, 마지막 하나는 숫자로 적는 번호(P.NO) */
const styleOf = (row: "head" | "total" | "body", kind: XlsxCol["kind"], v?: XlsxCell) =>
  row === "body" && kind === "c" && typeof v === "number" ? 13 : 1 + { head: 0, total: 4, body: 8 }[row] + KINDS.indexOf(kind);

function styles(): string {
  const c = XLSX_COLORS, font = (color: string, bold: boolean) => `<font>${bold ? "<b/>" : ""}<sz val="10"/><color rgb="FF${color}"/><name val="맑은 고딕"/><family val="2"/><charset val="129"/></font>`;
  const fill = (color: string) => `<fill><patternFill patternType="solid"><fgColor rgb="FF${color}"/><bgColor indexed="64"/></patternFill></fill>`;
  const side = ["left", "right", "top", "bottom"].map((s) => `<${s} style="thin"><color rgb="FF${c["th-line"]}"/></${s}>`).join("");
  const xf = (fmt: number, look: number, align: string) => `<xf numFmtId="${fmt}" fontId="${look}" fillId="${look === 3 ? 0 : look + 1}" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="${align}" vertical="center"${align === "right" ? ' indent="1"' : align === "left" ? ' wrapText="1" indent="1"' : ' wrapText="1"'}/></xf>`;
  const xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>', ...KINDS.map((k) => xf(49, 1, ALIGN[k])), ...KINDS.map((k) => xf(FORMAT[k], 2, ALIGN[k])), ...KINDS.map((k) => xf(FORMAT[k], 3, ALIGN[k])), xf(1, 3, "center")];
  return `<styleSheet xmlns="${MAIN}"><fonts count="4">${font(c.ink, false)}${font(c["th-fg"], true)}${font(c["total-fg"], true)}${font(c.ink, false)}</fonts>`
    + `<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${fill(c.th)}${fill(c.total)}</fills>`
    + `<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border>${side}<diagonal/></border></borders>`
    + `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.join("")}</cellXfs>`
    + `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
}

const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main", REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", PKG = "http://schemas.openxmlformats.org/package/2006";

/** 한 번에 글자로 만드는 줄 수: 큰 목록도 전체를 글자 하나로 들고 있지 않는다 */
const STEP = 500;
function* sheetXml({ cols, rows, rate }: XlsxSheet): Generator<string> {
  const end = rows.length + 2, last = colName(cols.length - 1);
  // 합계는 엑셀이 다시 셈하는 식으로 적고 지금 값도 함께 적는다: 줄을 고치거나 지우면 합계도 따라 바뀐다
  const totals = cols.map((c, i): { v: XlsxCell; f?: string } => {
    const col = colName(i);
    if (c.kind === "money") return { v: rows.reduce((n, r) => n + (typeof r[i] === "number" ? r[i] : 0), 0), f: `SUM(${col}3:${col}${end})` };
    if (rate?.at === i) { const [a, b] = rate.of.map((x) => `${colName(x)}2`); return { v: rate.value, f: `IF(AND(${a}>0,${b}<>0),(${a}-${b})/${a},"—")` }; }
    return { v: i === 0 ? "합계" : null };
  });
  const width = cols.map((c, i) => {
    // 글자 수가 아주 많은 목록에서도 인자 수에 걸리지 않게 하나씩 견준다
    let w = Math.max(NARROW, 1.1 * Math.max(widthOf(c.name), widthOf(shown(totals[i].v, c.kind)))); // 머리와 합계는 굵은 글자라 조금 넓다
    for (const r of rows) for (const x of shown(r[i] ?? null, c.kind).split("\n")) w = Math.max(w, widthOf(x));
    return Math.min(w, WIDE) + 3.5;
  });
  const cell = (ref: string, s: number, v: XlsxCell, f?: string) => {
    const fx = f ? `<f>${esc(f)}</f>` : "";
    if (typeof v === "number") return `<c r="${ref}" s="${s}">${fx}<v>${v}</v></c>`;
    if (f) return `<c r="${ref}" s="${s}" t="str">${fx}<v>${esc(v ?? "")}</v></c>`;
    return v ? `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>` : `<c r="${ref}" s="${s}"/>`;
  };
  const row = (n: number, ht: number, cells: string[]) => `<row r="${n}" ht="${ht}" customHeight="1">${cells.join("")}</row>`;
  const body = (r: XlsxCell[], n: number) => {
    const lines = cols.reduce((m, c, i) => (typeof r[i] === "string" ? Math.max(m, linesOf(r[i])) : m), 1);
    // 줄 높이는 409포인트까지만 받는다
    return row(n, Math.min(409, ROW_PT + (lines - 1) * LINE_PT), cols.map((c, i) => cell(colName(i) + n, styleOf("body", c.kind, r[i]), r[i] ?? null)));
  };
  yield `<worksheet xmlns="${MAIN}"><dimension ref="A1:${last}${end}"/>`
    + `<sheetViews><sheetView workbookViewId="0"><pane ySplit="2" topLeftCell="A3" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A3" sqref="A3"/></sheetView></sheetViews>`
    + `<sheetFormatPr defaultRowHeight="${ROW_PT}"/><cols>${width.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w.toFixed(2)}" customWidth="1"/>`).join("")}</cols><sheetData>`
    + row(1, 24, cols.map((c, i) => cell(colName(i) + 1, styleOf("head", c.kind), c.name)))
    + row(2, 22, cols.map((c, i) => cell(colName(i) + 2, styleOf("total", c.kind), totals[i].v, totals[i].f)));
  for (let k = 0; k < rows.length; k += STEP) yield rows.slice(k, k + STEP).map((r, i) => body(r, k + i + 3)).join("");
  // 글자로 적은 번호마다 초록 세모(「텍스트로 저장된 숫자」)가 붙지 않게
  yield `</sheetData><ignoredErrors><ignoredError sqref="A1:${last}${end}" numberStoredAsText="1"/></ignoredErrors></worksheet>`;
}

/** 조각으로 오는 글을 줄여서 담는다. 줄이는 일은 다른 스레드가 하므로 그동안 서버가 다른 요청에 답한다 */
async function pack(name: string, xml: Iterable<string>): Promise<ZipEntry> {
  let crc = 0, full = 0;
  const raw = function* () {
    for (const s of xml) { const b = Buffer.from(s, "utf8"); crc = crc32(b, crc); full += b.length; yield b; }
  };
  const out: Buffer[] = [];
  await pipeline(raw, createDeflateRaw(), async (src) => { for await (const c of src) out.push(c as Buffer); });
  return { name, bytes: out.reduce((n, b) => n + b.length, 0), full, crc32: crc, open: async () => (async function* () { yield* out; })() };
}

export async function xlsxFile(sheet: XlsxSheet): Promise<Uint8Array<ArrayBuffer>> {
  const parts: [string, string | Iterable<string>][] = [
    ["[Content_Types].xml", `<Types xmlns="${PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>`
      + [["workbook", "sheet.main"], ["worksheets/sheet1", "worksheet"], ["styles", "styles"]].map(([p, t]) => `<Override PartName="/xl/${p}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${t}+xml"/>`).join("") + "</Types>"],
    ["_rels/.rels", `<Relationships xmlns="${PKG}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml", `<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets><sheet name="${esc(sheet.name)}" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `<Relationships xmlns="${PKG}/relationships"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL}/styles" Target="styles.xml"/></Relationships>`],
    ["xl/styles.xml", styles()],
    ["xl/worksheets/sheet1.xml", sheetXml(sheet)],
  ];
  const entries: ZipEntry[] = [];
  for (const [name, xml] of parts) entries.push(await pack(name, (function* () { yield '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'; if (typeof xml === "string") yield xml; else yield* xml; })()));
  const out: Uint8Array[] = [];
  for await (const c of zipStream(entries, () => null)) out.push(c);
  return new Uint8Array(Buffer.concat(out));
}
