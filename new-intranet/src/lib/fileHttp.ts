/** 첨부 파일 주소(/files …)가 함께 쓰는 응답·검사 */
import "server-only";
import { FormError, idOf } from "./form";
import { reply, type Reply } from "./action";
import { logError } from "./log";
import { FILE_HEADER, FILE_NAME_HEADER, MAX_FILE_BYTES, TOO_BIG } from "./fileKinds";
import type { Target } from "./repo/paymentFiles";

const NO_STORE = { "Cache-Control": "private, no-store" };
/** 잠깐 안 되는 것은 503: 화면이 「다시 올리기」를 보인다 */
const json = (r: Reply) => Response.json(r, { status: r.ok ? 200 : r.busy ? 503 : 400, headers: NO_STORE });

/** 바꾸는 요청: 우리 화면이 보낸 것만 받고, 저장을 막는 때(전환·되살리기)와 오류 안내는 다른 저장 동작(action.reply)과 같게 */
export async function change<T extends Reply>(req: Request, fn: () => Promise<T>): Promise<Response> {
  if (req.headers.get(FILE_HEADER) !== "1") return json({ ok: false, msg: "이 화면에서만 첨부할 수 있습니다." });
  return json(await reply([], fn));
}
/** 읽는 요청(목록, 받기 전에 받을 수 있는지 묻기 ?check=1) */
export async function read(fn: () => Promise<object>): Promise<Response> {
  try {
    return Response.json({ ok: true, msg: "", ...(await fn()) }, { headers: NO_STORE });
  } catch (e) {
    if (e instanceof FormError) return json({ ok: false, msg: e.message });
    logError("files", "첨부 파일·목록을 읽지 못함", e);
    return Response.json({ ok: false, msg: "첨부 파일을 불러오지 못했습니다. 잠시 뒤 다시 열어 주세요." }, { status: 500, headers: NO_STORE });
  }
}
/** 올린 파일 이름 머리글(encodeURIComponent 한 것) */
export function nameOf(req: Request): string {
  try {
    return decodeURIComponent(req.headers.get(FILE_NAME_HEADER) ?? "");
  } catch {
    return "";
  }
}
export const plain = (msg: string, status: number) => new Response(msg, { status, headers: { "Content-Type": "text/plain; charset=utf-8", ...NO_STORE } });

/** ?pay=번호 또는 ?pro=번호&line=번호&line=번호 */
export function targetOf(q: URLSearchParams): Target {
  const pay = idOf(q.get("pay"));
  if (pay) return { pay };
  return { pro: idOf(q.get("pro")), lines: [...new Set(q.getAll("line").map(idOf).filter((n) => n > 0))] };
}

/** 본문을 한도까지만 읽는다. 크기를 속여 보내도(머리글 없음·거짓) 한도를 넘는 순간 멈춘다 */
export async function bodyWithin(req: Request, max = MAX_FILE_BYTES): Promise<Uint8Array> {
  if (Number(req.headers.get("content-length") ?? 0) > max) throw new FormError(TOO_BIG);
  const parts: Uint8Array[] = [];
  let size = 0;
  if (req.body)
    for await (const c of req.body as unknown as AsyncIterable<Uint8Array>) {
      size += c.length;
      if (size > max) throw new FormError(TOO_BIG);
      parts.push(c);
    }
  return Buffer.concat(parts);
}

export const disposition = (how: "inline" | "attachment", name: string) =>
  `${how}; filename="${name.replace(/[^\x20-\x7e]|["\\%]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase())}`;
