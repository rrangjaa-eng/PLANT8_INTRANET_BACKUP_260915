/**
 * 직원의 브라우저에서 깨진 화면을 서버 기록에 한 줄 남긴다. 서버에서 난 오류는 instrumentation 이 적지만 브라우저에서 난 것은 그 직원만 보았다.
 *   오류 화면(components/OopsBody) → sendBrowserError → POST /browser-error → takeBrowserError
 * 오류 이름·React 번호·오류 번호·화면 주소(「?」 앞까지)만 보낸다. 메시지에는 화면의 값이 섞일 수 있어 보내지 않고, 누구인지도 적지 않는다.
 * 심각도가 INFO 라 경보 메일(deploy/alerts/server-errors.json: ERROR 이상)은 늘지 않는다.
 */
import { errorNumber, logInfo } from "./log";
import { isStaleVersion } from "./staleVersion";

const KIND = /^[A-Za-z]\w{0,39}$/, REACT = /^\d{1,4}$/, DIGEST = /^\w{1,40}$/, PATH = /^(\/[\w-]{1,40}){1,8}$/;
const BODY_MAX = 1000;

/** 보낼 글. 배포 뒤 옛 화면은 새로고침하면 되는 일이라 보내지 않는다(null) */
export function browserErrorBody(e: unknown, path: string): string | null {
  if (isStaleVersion(e)) return null;
  const err = e instanceof Error ? (e as Error & { digest?: unknown }) : undefined;
  return JSON.stringify({ kind: err?.name || "Error", react: err?.message.match(/Minified React error #(\d+)/)?.[1], digest: errorNumber(err?.digest), path: path.split(/[?#]/)[0] });
}

/** 오류 화면이 뜰 때 한 번 부른다. 못 보내도 그대로 둔다: 오류 화면이 또 깨지면 안 된다 */
export function sendBrowserError(e: unknown): void {
  const body = browserErrorBody(e, location.pathname);
  if (body) fetch("/browser-error", { method: "POST", body, keepalive: true }).catch(() => {});
}

/** 10분에 한 사람 5건, 서버 하나에 모두 60건까지만 적는다. 화면 하나가 되풀이해 깨져도 기록이 넘치지 않게 */
const WINDOW = 10 * 60 * 1000, EACH = 5, TOTAL = 60;
let since = 0, total = 0;
const seen = new Map<number, Set<string>>();
export const clearBrowserErrors = () => { since = total = 0; seen.clear(); };
function room(who: number, what: string): boolean {
  if (Date.now() - since >= WINDOW) (clearBrowserErrors(), (since = Date.now()));
  const mine = seen.get(who) ?? new Set<string>();
  if (total >= TOTAL || mine.size >= EACH || mine.has(what)) return false;
  seen.set(who, mine.add(what));
  total++;
  return true;
}

/** 본문을 BODY_MAX 바이트까지만 읽는다. 넘으면 나머지를 받지 않고 null */
async function readShort(req: Request): Promise<string | null> {
  const reader = req.body?.getReader(), got: Uint8Array[] = [];
  for (let n = 0; reader; ) {
    const { done, value } = await reader.read();
    if (done) break;
    if ((n += value.length) > BODY_MAX) return void reader.cancel().catch(() => {}), null;
    got.push(value);
  }
  return Buffer.concat(got).toString("utf8");
}

/** POST /browser-error 가 하는 일. me: 로그인한 직원(없으면 받지 않는다). 정한 모양의 값만 적는다 */
export async function takeBrowserError(req: Request, me: { neo_no: number } | null | undefined): Promise<Response> {
  const answer = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });
  if (!me) return answer(401);
  const raw = await readShort(req);
  if (raw === null) return answer(413);
  let v: Record<string, unknown> | null = null;
  try { v = JSON.parse(raw); } catch { /* 아래에서 400 */ }
  const pick = (k: string, shape: RegExp) => { const x = v?.[k]; return typeof x === "string" && shape.test(x) ? x : undefined; };
  const kind = pick("kind", KIND), react = pick("react", REACT), digest = pick("digest", DIGEST), path = pick("path", PATH);
  if (!kind) return answer(400);
  const what = `${kind}${react ? ` React #${react}` : ""}`;
  if (room(me.neo_no, JSON.stringify([what, digest, path]))) logInfo("browser", `화면이 깨짐: ${what}`, { digest, path, version: process.env.K_REVISION });
  return answer(204);
}
