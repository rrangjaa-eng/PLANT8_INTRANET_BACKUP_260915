/**
 * 주소의 안내 글(msg·error, 틀린 칸의 까닭 bad)에 붙이는 서명(sig). 저장 결과는 주소에 실려 다음 화면으로 가는데, 예전엔 주소에 적힌 글을 그대로 보여
 * 누구나 「/login?error=…」 같은 주소를 보내 우리 화면에 가짜 안내를 띄울 수 있었다.
 * 쓰는 곳(form.withMsg·qs)이 서명을 붙이고 읽는 곳(form.sp)이 맞는 것만 남긴다. 화면마다 따로 보지 않는다. 시험: tests/flash-sign.test.ts
 */
import type * as Crypto from "node:crypto";

/** 브라우저에서 만드는 안내(components/DataEpoch). 브라우저에는 열쇠가 없어 글 자체를 정해 둔다: 이 글과 똑같을 때만 서명 없이 보인다 */
export const FIXED_FLASH: readonly string[] = [
  "로그인한 직원이 바뀌어 화면을 새로 열었습니다. 앞 직원이 입력하거나 체크하고 저장하지 않은 내용은 남아 있지 않으며, 직원이 바뀐 뒤 그 화면에서 누른 저장은 받지 않았습니다.",
];

/** form.ts 는 화면 부품도 쓰므로 import 로 부르면 브라우저 묶음에 들어간다. 서버에서만 있는 것을 그때 부른다 */
const crypto = () => (typeof process === "undefined" ? undefined : (process.getBuiltinModule?.("node:crypto") as typeof Crypto | undefined));
const mac = (key: string | undefined, msg: string, error: string, bad: string) =>
  key ? crypto()?.createHmac("sha256", key).update("flash\n" + JSON.stringify([msg.trim(), error.trim(), ...(bad ? [bad.trim()] : [])])).digest("base64url").slice(0, 22) ?? "" : "";
const fixed = (msg: string, error: string) => FIXED_FLASH.includes(msg ? (error ? "" : msg) : error);

/** 안내 글의 서명. 안내가 없거나 정해 둔 글이면 빈 글 */
export const flashSig = (msg = "", error = "", bad = "") =>
  !(msg.trim() || error.trim()) || (!bad && fixed(msg, error)) ? "" : mac(process.env.SESSION_SECRET, msg, error, bad);

/** 서버가 만든 안내인가. 열쇠를 바꾸는 동안에는 예전 열쇠(SESSION_SECRET_PREV)로 만든 것도 받는다 */
export function flashOk(msg = "", error = "", sig = "", bad = ""): boolean {
  if (!bad && fixed(msg, error)) return true;
  return sig.length === 22 && [process.env.SESSION_SECRET, process.env.SESSION_SECRET_PREV].some((key) => {
    const own = Buffer.from(mac(key, msg, error, bad)), got = Buffer.from(sig);
    return own.length === got.length && !!crypto()?.timingSafeEqual(own, got);
  });
}
