/** 업로드한 회사 로고(app_logo). 한 줄만 둔다: 바꾸거나 기본 로고로 되돌리면 앞의 이미지는 남지 않는다 */
import crypto from "node:crypto";
import { exec, nowKst, one, type Db } from "../db";
import { FormError } from "../form";
import { checkLogo, LOGO_BIG, LOGO_GREW, LOGO_MAX_BYTES, logoKey, logoShape } from "../logoRules";
import { trimLogo } from "./logoTrim";

export type LogoImage = { hash: string; mime: string; img: Buffer };
/** 폼에서 받은 로고 파일에서 빈 여백을 잘라 낸 것. key = 설정 값에 적을 글자 */
export async function logoFrom(file: unknown): Promise<LogoImage & { key: string }> {
  if (!(file instanceof File) || !file.size) throw new FormError("로고 파일을 선택해 주세요.");
  if (file.size > LOGO_MAX_BYTES) throw new FormError(LOGO_BIG);
  const sent = Buffer.from(await file.arrayBuffer());
  const ok = checkLogo(sent);
  if (typeof ok === "string") throw new FormError(ok);
  const cut = await trimLogo(sent, ok.mime);
  const bad = typeof cut === "string" ? cut : logoShape(cut.w, cut.h) ?? (cut.img.length > LOGO_MAX_BYTES ? LOGO_GREW : null);
  if (typeof cut === "string" || bad) throw new FormError(bad!);
  const { img, w, h } = cut;
  const hash = crypto.createHash("sha256").update(img).digest("hex").slice(0, 16);
  return { hash, mime: ok.mime, img, key: logoKey({ hash, w, h }) };
}
/** 설정 저장(saveSettings)의 트랜잭션 안에서 부른다: 설정 값과 이미지가 따로 바뀌지 않게. null = 기본 로고로 */
export async function storeLogo(c: Db, x: LogoImage | null) {
  if (!x) return exec("DELETE FROM app_logo WHERE id = 1", [], c);
  return exec(
    `INSERT INTO app_logo (id, hash, mime, img, updated_at) VALUES (1, ?, ?, ?, ?) AS n
     ON DUPLICATE KEY UPDATE hash = n.hash, mime = n.mime, img = n.img, updated_at = n.updated_at`,
    [x.hash, x.mime, x.img, nowKst()], c);
}
export const readLogo = () => one<LogoImage>("SELECT hash, mime, img FROM app_logo WHERE id = 1");
