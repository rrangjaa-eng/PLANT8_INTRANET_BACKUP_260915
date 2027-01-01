/** 목록의 「엑셀로 받기」(CSV). 칸 하나를 적는 법(수식 막기, 금액·날짜 표기)은 afterCutover.csvCell 한 곳이다 */
import "server-only";
import { csvCell } from "./afterCutover";
import { nowKst } from "./dates";
import { FormError, sp } from "./form";
import { disposition, plain, read } from "./fileHttp";

/** 한 번에 받는 건수의 끝. 목록 함수가 건수를 꼭 받아서 적는 값이고, 실제 자료는 이보다 훨씬 적다 */
export const CSV_ALL = 1_000_000;

/** 글자 칸. 수식처럼 보이는 글자를 막는다 */
export const textCell = (v: string | null | undefined) => csvCell("", "", (v ?? "").trim());
/** 금액 칸(화면과 같은 쉼표) */
export const moneyCell = (v: string | number | null | undefined) => csvCell("QUOTATION_PAYMENT", "pay_money", v === null || v === undefined ? "" : String(v));
/** 계좌번호 칸: 숫자와 「-」·빈칸뿐이면 늘 글자로 적는다. 엑셀이 앞 0을 지우거나 1-2-3 을 날짜로 바꾸지 않게 */
export const accountCell = (v: string) => (/^\d[\d\s-]*$/.test(v.trim()) ? `="${v.trim()}"` : textCell(v));

/** 주소의 검색 조건(화면의 searchParams 와 같은 꼴) */
export const queryOf = (req: Request) => sp(Object.fromEntries(new URL(req.url).searchParams));

/** 받기 바로 앞에 할 일(받은 기록). 까닭을 돌려주면 내주지 않는다 */
type Before = () => Promise<string | null>;
/** 계좌번호 같은 것이 든 파일의 받은 기록(audit.auditView)을 남기지 못했을 때의 까닭 */
export const NOT_LOGGED = "받은 기록을 남기지 못해 내려받지 않았습니다. 잠시 뒤 다시 눌러 주세요.";

/** 목록을 파일로 내준다. 받을 것이 없으면 까닭을 말한다 */
export const csvReply = (req: Request, what: string, head: string[], lines: string[][], before?: Before): Promise<Response> =>
  csvFile(req, what, lines.length ? "" : `받을 ${what}가 없습니다.`, [head, ...lines], before);

/** 줄을 그대로 파일로 내준다. none: 내주지 않을 까닭(있으면 그것을 말한다). ?check=1 이면 받을 수 있는지만 답한다(components/Download) */
export async function csvFile(req: Request, what: string, none: string, lines: string[][], before?: Before): Promise<Response> {
  if (new URL(req.url).searchParams.get("check"))
    return read(async () => {
      if (none) throw new FormError(none);
      return {};
    });
  if (none) return plain(none, 400);
  const stop = await before?.();
  if (stop) return plain(stop, 503);
  return new Response("\uFEFF" + lines.map((x) => x.join(",")).join("\r\n") + "\r\n", {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": disposition("attachment", `${what}_${nowKst().slice(0, 16).replace(/[-: ]/g, "")}.csv`),
      "Cache-Control": "private, no-store",
    },
  });
}
