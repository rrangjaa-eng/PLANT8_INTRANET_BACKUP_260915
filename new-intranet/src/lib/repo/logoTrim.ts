/** 업로드한 로고의 빈 여백 자르기. 여백이 남으면 자리마다 정한 크기(globals.css 의 .site-logo)를 여백이 차지해 로고가 작게 보인다 */
import type sharpType from "sharp";
import type { FileMime } from "../fileKinds";
import { LOGO_BROKEN, LOGO_MAX_SIDE } from "../logoRules";

/** 흰 바탕에서 글자로 보는 차이. JPG 는 흰 곳도 조금 얼룩진다 */
const NEAR_WHITE = 255 - 24;
const FAINT = 10;
type Box = { left: number; top: number; width: number; height: number };

/** ink 가 참인 곳을 둘러싼 네모. 없으면 null. step = 점 하나가 차지하는 칸 수 */
function inkBox(d: Uint8Array, w: number, h: number, step: number, ink: (v: number) => boolean): Box | null {
  let l = w, r = -1, t = -1, b = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (ink(d[(y * w + x) * step])) {
    if (t < 0) t = y;
    b = y;
    if (x < l) l = x;
    if (x > r) r = x;
  }
  return r < 0 ? null : { left: l, top: t, width: r - l + 1, height: b - t + 1 };
}

/**
 * 투명한 여백을, 투명한 곳이 없는 그림이면 흰 여백을 잘라 낸다. 색이 있는 바탕은 로고의 일부로 보고 자르지 않는다.
 * 자를 것이 없으면 받은 파일 그대로. 열리지 않거나 아무것도 그려지지 않은 그림은 안내 문구
 */
export async function trimLogo(sent: Buffer, mime: FileMime): Promise<{ img: Buffer; w: number; h: number } | string> {
  try {
    // 로고를 내줄 때(/logo)는 쓰지 않는 큰 부품이라 업로드할 때만 불러온다
    const sharp: typeof sharpType = (await import("sharp")).default;
    // 휴대폰 사진처럼 「돌려서 보기」가 적힌 파일은 보이는 방향으로 돌린 뒤에 잰다
    const open = () => sharp(sent, { limitInputPixels: LOGO_MAX_SIDE ** 2, failOn: "error" }).autoOrient().toColourspace("srgb");
    const { isOpaque } = await sharp(sent, { limitInputPixels: LOGO_MAX_SIDE ** 2, failOn: "error" }).stats();
    // 한 칸만 풀어 메모리를 아낀다: 투명한 정도, 또는 세 색을 겹친 값(셋 다 흰 곳만 높다)
    const one = isOpaque ? open().removeAlpha().bandbool("and").toColourspace("b-w") : open().ensureAlpha().extractChannel("alpha");
    const { data, info } = await one.raw().toBuffer({ resolveWithObject: true });
    const box = inkBox(data, info.width, info.height, info.channels, isOpaque ? (v) => v < NEAR_WHITE : (v) => v > FAINT);
    if (!box) return "이미지에 보이는 내용이 없습니다. 다른 파일을 선택해 주세요.";
    const { width: w, height: h } = box;
    const { orientation = 1, isPalette } = await sharp(sent).metadata();
    if (w === info.width && h === info.height && orientation === 1) return { img: sent, w, h };
    const cut = open().extract(box);
    // 색을 256개로 줄여 둔 PNG 는 그대로 줄여 둔 채 저장한다(풀어 저장하면 받은 파일보다 커진다)
    const img = await (mime === "image/png" ? cut.png({ compressionLevel: 9, palette: isPalette })
      : mime === "image/webp" ? cut.webp({ quality: 95 })
      : cut.jpeg({ quality: 95, chromaSubsampling: "4:4:4" })).toBuffer();
    return { img, w, h };
  } catch {
    return LOGO_BROKEN;
  }
}
