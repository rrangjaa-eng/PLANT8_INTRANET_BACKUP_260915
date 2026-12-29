/**
 * DB에 두는 비밀 값(메일 비밀번호)을 암호로 바꿔 저장한다 (2026-12-17 사용자 결정).
 *   - 열쇠는 웹 서버의 SESSION_SECRET(비밀 보관함)에서 만든다. DB 백업이나 DB 비밀번호만 가진 가져오기 작업은 값을 읽지 못한다.
 *   - AES-256-GCM. 저장 모양 「enc1:」+base64(iv 12 · tag 16 · 암호문). 같은 값도 저장할 때마다 다르게 보인다.
 *   - SESSION_SECRET 을 바꿀 때는 deploy/rotate-secret.sh 가 한동안 예전 값을 SESSION_SECRET_PREV 로 함께 넣는다. 그동안 예전 열쇠로 잠근 값도
 *     풀고, 웹 서버가 켤 때 새 열쇠로 다시 잠근다(settings.sealStoredSecrets). 그래서 열쇠를 바꿔도 반려 메일 비밀번호를 다시 넣지 않아도 된다.
 *     두 열쇠로도 풀리지 않으면 「없음」으로 보고 서버 로그에 남긴다(설정 화면에서 다시 입력).
 *   - 「enc1:」이 아닌 값은 규칙 전 평문: 그대로 읽고, 웹 서버가 켤 때 암호로 바꿔 둔다(settings.sealStoredSecrets).
 */
import crypto from "node:crypto";

const PREFIX = "enc1:";

// 로그인 서명과 같은 값을 그대로 쓰지 않고, 쓰임새 이름을 붙여 따로 만든 열쇠
const derive = (s: string, use = "app_setting secret v1") => Buffer.from(crypto.hkdfSync("sha256", s, "plant8", use, 32));

/** 지금 열쇠. 없으면 null: 가져오기 작업에는 일부러 주지 않는다(deploy/common.sh deploy_job). 그곳에서도 설정은 읽으므로 푸는 쪽은 오류를 내지 않는다 */
function key(use?: string): Buffer | null {
  const s = process.env.SESSION_SECRET;
  return s && s.length >= 32 ? derive(s, use) : null;
}
function mustKey(use?: string): Buffer {
  const k = key(use);
  if (!k) throw new Error("SESSION_SECRET 환경변수(32자 이상)가 필요합니다.");
  return k;
}
/** 열쇠를 알아보는 짧은 글자(열쇠는 되짚을 수 없다). 버린 열쇠 목록(settings.sealStoredSecrets)에 적는다 */
const markOf = (k: Buffer | null) => (k ? crypto.createHmac("sha256", k).update("app_setting key mark").digest("hex").slice(0, 16) : null);
/** 지금 열쇠와 예전 열쇠의 글자. 없으면 null */
export const keyMarks = () => ({ now: markOf(key()), old: markOf(oldKey()) });
/** 열쇠를 바꾸는 동안만 있는 예전 열쇠(deploy/rotate-secret.sh). 없으면 null */
function oldKey(): Buffer | null {
  const s = process.env.SESSION_SECRET_PREV;
  return s && s.length >= 32 && s !== process.env.SESSION_SECRET ? derive(s) : null;
}

function open(stored: string, k: Buffer | null): string | null {
  if (!k) return null;
  try {
    const raw = Buffer.from(stored.slice(PREFIX.length), "base64");
    const d = crypto.createDecipheriv("aes-256-gcm", k, raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/** 비밀 값이 바뀌었는지만 가리는 표시(화면 지문용). 서버 열쇠로 만들어, 이 표시만 보고 값을 맞혀 볼 수 없다 */
export const secretMark = (plain: string) => (plain ? crypto.createHmac("sha256", mustKey("app_setting secret mark v1")).update(plain).digest("hex").slice(0, 16) : "");

export const isSealed = (v: string) => v.startsWith(PREFIX);

export function seal(plain: string): string {
  if (!plain) return "";
  const k = mustKey();
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", k, iv);
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return PREFIX + Buffer.concat([iv, c.getAuthTag(), body]).toString("base64");
}

/** 풀지 못하면 null (열쇠가 없음·바뀜·값이 상함). 지금 열쇠로 안 풀리면 예전 열쇠(있을 때)로 */
export function unseal(stored: string): string | null {
  if (!isSealed(stored)) return stored;
  return open(stored, key()) ?? open(stored, oldKey());
}

/** 새 열쇠로 다시 잠가야 하는 값인가: 규칙 전 평문이거나, 지금 열쇠로는 안 풀리고 예전 열쇠로만 풀리는 값 */
export function needsReseal(stored: string): boolean {
  if (!stored) return false;
  if (!isSealed(stored)) return true;
  return open(stored, key()) === null && open(stored, oldKey()) !== null;
}

/** 지금 열쇠 하나로 풀리는가(예전 열쇠를 빼도 되는가). 빈 값은 풀 것이 없어 참, 평문은 아직 잠그지 않은 것이라 거짓 */
export const opensNow = (stored: string): boolean => !stored || (isSealed(stored) && open(stored, key()) !== null);
