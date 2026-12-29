/** 첨부 파일 주소(/files …)가 함께 쓰는 응답·검사 */
import "server-only";
import { BusyError, FormError, idOf } from "./form";
import { reply, type Reply } from "./action";
import { logError } from "./log";
import { FILE_HEADER, FILE_NAME_HEADER, MAX_FILE_BYTES, TOO_BIG } from "./fileKinds";
import type { Member } from "./roles";
import { requireUser } from "./session";
import type { Target } from "./repo/paymentFiles";

const NO_STORE = { "Cache-Control": "private, no-store" };
/** 잠깐 안 되는 것은 503: 화면이 「다시 올리기」를 보인다 */
const json = (r: Reply) => Response.json(r, { status: r.ok ? 200 : r.busy ? 503 : 400, headers: NO_STORE });

/** 바꾸는 요청: 우리 화면이 보낸 것만 받고, 저장을 막는 때(전환·되살리기)와 오류 안내는 다른 저장 동작(action.reply)과 같게.
 * 직원 확인(requireUser)은 저장 관문 안에서 한다: 그래야 잠근 뒤 그 직원이 아직 쓸 수 있는 계정인지 다시 본다(db.tx holdActing). 밖에서 하면 올리는 사이 막힌 직원의 것도 저장된다 */
export async function change<T extends Reply>(req: Request, fn: (me: Member) => Promise<T>): Promise<Response> {
  if (req.headers.get(FILE_HEADER) !== "1") return json({ ok: false, msg: "이 화면에서만 첨부할 수 있습니다." });
  return json(await reply([], async () => fn(await requireUser())));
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

/** 화면이 본 업체의 지문(paymentFiles.partyOf) */
export const partyFrom = (q: URLSearchParams) => q.get("party") ?? undefined;

/** 한 서버가 함께 들고 있을 올리기 본문의 합계. 웹 서버 메모리(deploy/common.sh 512MB)에서 화면이 쓸 몫을 남긴 만큼이다 */
const HOLD_BYTES = 120 * 1024 * 1024;
let holding = 0;
const HOLD_FULL = "지금 증빙을 올리는 사람이 많아 받지 못했습니다. 잠시 뒤 다시 눌러 주세요.";

/**
 * 본문을 한도까지만 읽어 fn 에 넘긴다. 크기를 속여 보내도(머리글 없음·거짓) 한도를 넘는 순간 멈춘다.
 * 읽기 전에 그 크기만큼 자리를 잡고 fn 이 끝나면(보관함에 다 둔 뒤) 놓는다: 큰 파일이 한꺼번에 몰려 서버가 메모리 부족으로 꺼지면 남이 저장하던 것까지 끊긴다.
 */
export async function withBody<T>(req: Request, fn: (data: Uint8Array) => Promise<T>, max = MAX_FILE_BYTES): Promise<T> {
  const said = Number(req.headers.get("content-length") || NaN);
  if (said > max) throw new FormError(TOO_BIG);
  // 크기를 말하지 않았으면 한도만큼. 말했으면 그만큼만 받는다
  const room = said >= 0 ? said : max;
  if (holding + room > HOLD_BYTES) throw new BusyError(HOLD_FULL);
  holding += room;
  try {
    // 조각을 모았다가 다시 붙이면 두 배를 쓴다: 처음부터 한 자리에 받는다
    const buf = new Uint8Array(room);
    let size = 0;
    if (req.body)
      for await (const c of req.body as unknown as AsyncIterable<Uint8Array>) {
        if (size + c.length > room) throw new FormError(TOO_BIG);
        buf.set(c, size);
        size += c.length;
      }
    return await fn(buf.subarray(0, size));
  } finally {
    holding -= room;
  }
}

export const disposition = (how: "inline" | "attachment", name: string) =>
  `${how}; filename="${name.replace(/[^\x20-\x7e]|["\\%]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase())}`;
