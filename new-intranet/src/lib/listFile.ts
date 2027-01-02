/** 목록의 「엑셀로 받기」(xlsx)와 파일로 내주는 공통 절차(받을 수 있는지 묻기, 받은 기록, 이름) */
import "server-only";
import { nowKst } from "./dates";
import { FormError, sp } from "./form";
import { disposition, plain, read } from "./fileHttp";
import { storedAmount } from "./money";
import { xlsxFile, type XlsxCell, type XlsxCol, type XlsxSheet } from "./xlsx";

/** 한 번에 받는 건수의 끝. 목록 함수가 건수를 꼭 받아서 적는 값이고, 실제 자료는 이보다 훨씬 적다 */
export const LIST_ALL = 1_000_000;

/** 글자 칸 */
export const textOf = (v: string | null | undefined): XlsxCell => (v ?? "").trim() || null;
/** 금액 칸: 화면과 같은 규칙으로 읽은 숫자라 엑셀에서 바로 더할 수 있다. 숫자가 없는 옛 글자는 적힌 그대로 보인다 */
export const moneyOf = (v: string | number | null | undefined): XlsxCell => storedAmount(v) ?? textOf(String(v ?? ""));
/** 수익률 칸: 화면의 글자(rules.rateText)와 같은 값. 셈할 수 없는 「—」는 글자 그대로 */
export const rateOf = (text: string): XlsxCell => (text.endsWith("%") ? Number((Number(text.slice(0, -1)) / 100).toFixed(4)) : text);

/** 주소의 검색 조건(화면의 searchParams 와 같은 꼴) */
export const queryOf = (req: Request) => sp(Object.fromEntries(new URL(req.url).searchParams));

/** 받기 바로 앞에 할 일(받은 기록). 까닭을 돌려주면 내주지 않는다 */
export type Before = () => Promise<string | null>;
/** 계좌번호 같은 것이 든 파일의 받은 기록(audit.auditView)을 남기지 못했을 때의 까닭 */
export const NOT_LOGGED = "받은 기록을 남기지 못해 내려받지 않았습니다. 잠시 뒤 다시 눌러 주세요.";

/** 파일 하나를 내준다. none: 내주지 않을 까닭(있으면 그것을 말한다). ?check=1 이면 받을 수 있는지만 답한다(components/Download) */
export async function sendFile(req: Request, what: string, none: string, file: { ext: string; type: string; body: () => BodyInit | Promise<BodyInit> }, before?: Before): Promise<Response> {
  if (new URL(req.url).searchParams.get("check"))
    return read(async () => {
      if (none) throw new FormError(none);
      return {};
    });
  if (none) return plain(none, 400);
  // 파일을 다 만든 뒤에 적는다: 만들다 멈추면 받지 않은 것이 받은 것으로 남는다
  const body = await file.body();
  const stop = await before?.();
  if (stop) return plain(stop, 503);
  return new Response(body, {
    headers: {
      "Content-Type": file.type,
      "Content-Disposition": disposition("attachment", `${what}_${nowKst().slice(0, 16).replace(/[-: ]/g, "")}.${file.ext}`),
      "Cache-Control": "private, no-store",
    },
  });
}

/** 목록을 엑셀 파일로 내준다. 받을 것이 없으면 까닭을 말한다 */
export const listReply = (req: Request, what: string, cols: XlsxCol[], rows: XlsxCell[][], more: { rate?: XlsxSheet["rate"]; before?: Before } = {}): Promise<Response> =>
  sendFile(req, what, rows.length ? "" : `받을 ${what}가 없습니다.`, {
    ext: "xlsx", type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", body: () => xlsxFile({ name: what, cols, rows, rate: more.rate }),
  }, more.before);
