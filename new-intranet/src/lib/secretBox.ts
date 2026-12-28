/**
 * DB에 두는 비밀 값(메일 비밀번호)을 암호로 바꿔 저장한다 (2026-12-17 사용자 결정).
 *   - 열쇠는 웹 서버의 SESSION_SECRET(비밀 보관함)에서 만든다. DB 백업이나 DB 비밀번호만 가진 가져오기 작업은 값을 읽지 못한다.
 *   - AES-256-GCM. 저장 모양 「enc1:」+base64(iv 12 · tag 16 · 암호문). 같은 값도 저장할 때마다 다르게 보인다.
 *   - SESSION_SECRET 을 바꾸면 예전 값은 풀리지 않는다: 「없음」으로 보고 서버 로그에 남긴다(설정 화면에서 다시 입력).
 *   - 「enc1:」이 아닌 값은 규칙 전 평문: 그대로 읽고, 웹 서버가 켤 때 암호로 바꿔 둔다(settings.sealStoredSecrets).
 */
import crypto from "node:crypto";

const PREFIX = "enc1:";

function key(use = "app_setting secret v1"): Buffer {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error("SESSION_SECRET 환경변수(32자 이상)가 필요합니다.");
  // 로그인 서명과 같은 값을 그대로 쓰지 않고, 쓰임새 이름을 붙여 따로 만든 열쇠
  return Buffer.from(crypto.hkdfSync("sha256", s, "plant8", use, 32));
}

export const isSealed = (v: string) => v.startsWith(PREFIX);

export function seal(plain: string): string {
  if (!plain) return "";
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return PREFIX + Buffer.concat([iv, c.getAuthTag(), body]).toString("base64");
}

/** 풀지 못하면 null (열쇠가 바뀜·값이 상함) */
export function unseal(stored: string): string | null {
  if (!isSealed(stored)) return stored;
  try {
    const raw = Buffer.from(stored.slice(PREFIX.length), "base64");
    const d = crypto.createDecipheriv("aes-256-gcm", key(), raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/** 비밀 값이 바뀌었는지만 가리는 표시(화면 지문용). 서버 열쇠로 만들어, 이 표시만 보고 값을 맞혀 볼 수 없다 */
export const secretMark = (plain: string) => (plain ? crypto.createHmac("sha256", key("app_setting secret mark v1")).update(plain).digest("hex").slice(0, 16) : "");
