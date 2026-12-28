/**
 * 서버 오류 기록 한 곳. 서버 코드·가져오기 작업은 console.error 대신 이것만 쓴다(tests/log-error.test.ts).
 *
 * 왜: DB 라이브러리(mysql2)의 오류에는 값을 채운 저장 문장(err.sql)이 붙고, 메시지에도 값이 들어간다
 * (예: Duplicate entry '110-123-456789' for key ...). 오류 객체를 그대로 찍으면 계좌번호·예금주·비밀번호 해시가
 * Cloud Logging 에 30일 남아 로그 권한이 있는 모두가 본다.
 * 그래서 DB 오류는 오류 이름·번호와 칸·키 이름만 남기고, 문장·값·첫 줄(메시지)은 버린다.
 * 다른 오류는 메시지와 호출 위치를 남긴다(코드가 만든 문구라 값이 없다).
 *
 * 한 줄 JSON(severity: ERROR)으로 찍는다: Cloud Run 이 심각도로 읽어 오류 경보(deploy/setup-alerts.sh)가 이것을 센다.
 */

type DbLike = { code?: unknown; errno?: unknown; sqlState?: unknown; sqlMessage?: unknown };
const isDb = (e: unknown): e is Error & DbLike =>
  e instanceof Error && ("sqlState" in e || "sqlMessage" in e || (typeof (e as DbLike).code === "string" && /^(ER_|PROTOCOL_|ECONN|ETIMEDOUT)/.test(String((e as DbLike).code))));

/** 값이 없는 오류 요약. DB 오류는 「DB 오류 ER_DUP_ENTRY(1062) 키 uq_x」처럼 이름만 */
export function errorSummary(e: unknown): string {
  if (isDb(e)) {
    const m = typeof e.sqlMessage === "string" ? e.sqlMessage : "";
    // 칸·키·표 이름만 가져온다(작은따옴표 안이라도 값 자리에 있는 것은 가져오지 않는다)
    const name = m.match(/\b(?:column|key|Table)\s+'([\w.`$]+)'/i)?.[1];
    return `DB 오류 ${String(e.code ?? "알 수 없음")}${e.errno ? `(${String(e.errno)})` : ""}${name ? ` ${name}` : ""}`;
  }
  if (e instanceof Error) return e.name === "Error" ? e.message : `${e.name}: ${e.message}`;
  return typeof e === "string" ? e : "알 수 없는 오류";
}

/** 오류 객체에서 호출 위치만(첫 줄 = 메시지는 값이 들 수 있어 뺀다) */
function where(e: unknown): string | undefined {
  if (!(e instanceof Error) || !e.stack) return undefined;
  return e.stack.split("\n").slice(1, 8).map((l) => l.trim()).join("\n") || undefined;
}

type Ctx = Record<string, string | number | undefined>;
/** 화면 주소(path)는 「?」 앞까지만 남긴다: 뒤에는 검색한 업체·사람 이름 같은 글자가 들어 있다 */
const safeCtx = (ctx: Ctx = {}): Ctx => (typeof ctx.path === "string" ? { ...ctx, path: ctx.path.split(/[?#]/)[0] } : ctx);

/**
 * 오류 한 건을 남긴다. tag 는 [action]·[sync] 같은 갈래, ctx 는 화면 주소·작업 이름 같은 값 없는 맥락만.
 * e 를 빼면 문구만 남긴다(예: 설정을 읽지 못해 기본값으로 계산함).
 */
export function logError(tag: string, msg: string, e?: unknown, ctx?: Ctx) {
  const line = {
    severity: "ERROR",
    message: `[${tag}] ${msg}${e === undefined ? "" : `: ${errorSummary(e)}`}`,
    ...safeCtx(ctx),
    ...(e === undefined ? {} : { stack: where(e) }),
  };
  // 세금 식처럼 화면(브라우저)에서도 도는 공통 코드가 부를 수 있다. 브라우저에는 서버 기록이 없으므로 그 창의 콘솔에만
  if (typeof process === "undefined" || !process.stderr) console.error(line.message);
  else process.stderr.write(JSON.stringify(line) + "\n");
}

/**
 * 사람이 봐야 하지만 실패는 아닌 일(예: 예전 서버 자료가 하루 넘게 안 옴, 전환 뒤 예전 인트라넷에 입력이 들어옴).
 * 기록 글자는 늘 「[tag] 경고: …」이고 경보(deploy/alerts/sync-warning.json)가 이 글자를 찾는다. 실패는 logError(「[tag] 실패: …」).
 */
export function logWarn(tag: string, msg: string, ctx?: Ctx) {
  const line = { severity: "WARNING", message: `[${tag}] 경고: ${msg}`, ...safeCtx(ctx) };
  if (typeof process === "undefined" || !process.stderr) console.warn(line.message);
  else process.stderr.write(JSON.stringify(line) + "\n");
}

/**
 * 직원이 기다린 일(실패는 아니지만 느림). 기록 글자는 늘 「[tag] 느림: …」이고 severity 는 ERROR 다:
 * 새 경보를 만들지 않고 이미 켜진 「서버 오류 기록」 경보(deploy/alerts/server-errors.json)가 알리게 하려고(한도는 src/lib/slow.ts).
 */
export function logSlow(tag: string, msg: string, ctx?: Ctx) {
  const line = { severity: "ERROR", message: `[${tag}] 느림: ${msg}`, ...safeCtx(ctx) };
  if (typeof process === "undefined" || !process.stderr) console.error(line.message);
  else process.stderr.write(JSON.stringify(line) + "\n");
}
