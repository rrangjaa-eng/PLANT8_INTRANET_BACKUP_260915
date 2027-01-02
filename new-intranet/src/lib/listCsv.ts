/** 「전환하면 삭제될 입력」을 받는 CSV(wipeExport.ts). 칸 하나를 적는 법(수식 막기, 금액·날짜 표기)은 afterCutover.csvCell 한 곳이다. 목록의 엑셀은 listFile.ts */
import "server-only";
import { csvCell } from "./afterCutover";
import { sendFile, type Before } from "./listFile";

/** 글자 칸. 수식처럼 보이는 글자를 막는다 */
export const textCell = (v: string | null | undefined) => csvCell("", "", (v ?? "").trim());
/** 금액 칸(화면과 같은 쉼표) */
export const moneyCell = (v: string | number | null | undefined) => csvCell("QUOTATION_PAYMENT", "pay_money", v === null || v === undefined ? "" : String(v));
/** 계좌번호 칸: 숫자와 「-」·빈칸뿐이면 늘 글자로 적는다. 엑셀이 앞 0을 지우거나 1-2-3 을 날짜로 바꾸지 않게 */
export const accountCell = (v: string) => (/^\d[\d\s-]*$/.test(v.trim()) ? `="${v.trim()}"` : textCell(v));

/** 줄을 그대로 CSV 파일로 내준다. none: 내주지 않을 까닭 */
export const csvFile = (req: Request, what: string, none: string, lines: string[][], before?: Before): Promise<Response> =>
  sendFile(req, what, none, { ext: "csv", type: "text/csv; charset=utf-8", body: () => "\uFEFF" + lines.map((x) => x.join(",")).join("\r\n") + "\r\n" }, before);
