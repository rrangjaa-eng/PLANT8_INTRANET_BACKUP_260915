/** 업로드한 로고의 빈 여백 자르기. 여백이 남으면 자리마다 정한 크기(globals.css 의 .site-logo)를 여백이 차지해 로고가 작게 보인다 */
import type { FileMime } from "../fileKinds";
import { LOGO_BROKEN, LOGO_MAX_BYTES, LOGO_MAX_PIXELS } from "../logoRules";

const FAINT = 10;
/** 바탕이 흰색인지 보는 값. 아주 옅은 회색(#f0f0f0) 바탕은 색이 있는 바탕이다 */
const WHITE = 250;
type Box = { left: number; top: number; width: number; height: number };

/** at 안에서 ink 가 참인 곳을 둘러싼 네모. 없으면 null */
function inkBox(at: Box, w: number, ink: (i: number) => boolean): Box | null {
  const x1 = at.left + at.width, y1 = at.top + at.height;
  let l = x1, r = -1, t = -1, b = -1;
  for (let y = at.top; y < y1; y++) for (let x = at.left; x < x1; x++) if (ink(y * w + x)) {
    if (t < 0) t = y;
    b = y;
    if (x < l) l = x;
    if (x > r) r = x;
  }
  return r < 0 ? null : { left: l, top: t, width: r - l + 1, height: b - t + 1 };
}

/** 흰 종이에 그린 로고인가: 거의 다 칠해져 있고 가장자리의 절반 이상이 흰색. 모서리만 투명한 흰 카드는 맞고, 투명한 바탕의 흰 글씨는 아니다 */
function onWhite(at: Box, w: number, d: Uint8Array, dark: (i: number) => number): boolean {
  let solid = 0, edge = 0, whites = 0;
  for (let y = 0; y < at.height; y++) for (let x = 0; x < at.width; x++) {
    const i = (at.top + y) * w + at.left + x, full = d[i * 4 + 3] > 255 - FAINT;
    if (full) solid++;
    if (y > 0 && x > 0 && y < at.height - 1 && x < at.width - 1) continue;
    edge++;
    if (full && dark(i) <= 255 - WHITE) whites++;
  }
  return solid >= at.width * at.height * 0.9 && whites >= edge / 2;
}

/** 그림을 푸는 동안 메모리를 많이 쓰므로 한 번에 하나씩만 처리한다 */
let last: Promise<unknown> = Promise.resolve();
export function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const mine = last.then(work);
  last = mine.catch(() => {});
  return mine;
}
export const trimLogo = (sent: Buffer, mime: FileMime) => inTurn(() => trim(sent, mime));

/**
 * 투명한 여백을 자르고, 흰 바탕이면 흰 여백도 자른다. 색이 있는 바탕은 로고의 일부로 보고 자르지 않는다.
 * 자를 것이 없으면 받은 파일 그대로. 열리지 않거나 아무것도 그려지지 않은 그림은 안내 문구
 */
async function trim(sent: Buffer, mime: FileMime): Promise<{ img: Buffer; w: number; h: number } | string> {
  // 큰 부품이라 로고를 업로드할 때와 밝은 로고를 만들 때(logoLight.ts)만 불러온다. 부품을 불러오지 못한 것은 파일 탓이 아니므로 try 밖에 둔다
  const sharp = (await import("sharp")).default;
  // 풀어 둔 그림을 쌓아 두지 않고 한 줄로만 처리해 메모리를 아낀다
  sharp.cache(false);
  sharp.concurrency(1);
  const read = () => sharp(sent, { limitInputPixels: LOGO_MAX_PIXELS, failOn: "error" });
  try {
    const { orientation = 1, isPalette, bitsPerSample = 8, hasAlpha, space } = await read().metadata();
    // 한 번만 풀어 재고 자른다(풀 때마다 메모리가 는다). 휴대폰 사진처럼 「돌려서 보기」가 적힌 파일은 보이는 방향으로 돌린다
    const { data: d, info: { width, height, channels } } = await read().autoOrient().toColourspace("srgb").ensureAlpha().raw({ depth: "uchar" }).toBuffer({ resolveWithObject: true });
    /** 흰 종이에 놓았을 때 비치는 진하기. 세 색 가운데 가장 진한 것 */
    const dark = (i: number) => (255 - Math.min(d[i * 4], d[i * 4 + 1], d[i * 4 + 2])) * d[i * 4 + 3] / 255;
    const lossless = mime === "image/png" || (mime === "image/webp" && sent.includes("VP8L"));
    // 손실 압축은 흰 곳도 조금 얼룩진다
    const stain = lossless ? 4 : 10;
    const seen = inkBox({ left: 0, top: 0, width, height }, width, (i) => d[i * 4 + 3] > FAINT);
    let box = seen;
    if (seen && onWhite(seen, width, d, dark)) {
      box = inkBox(seen, width, (i) => dark(i) > stain);
      // 투명한 바탕에 꽉 찬 흰 네모는 흰 로고이므로 투명한 여백만 자른다
      if (!box && (seen.width < width || seen.height < height)) box = seen;
    }
    if (!box) return "이미지에 보이는 내용이 없습니다. 다른 파일을 선택해 주세요.";
    const size = { w: box.width, h: box.height };
    if (size.w === width && size.h === height && orientation === 1) return { img: sent, ...size };
    const cut = () => sharp(d, { raw: { width, height, channels } }).extract(box);
    if (mime === "image/png") {
      // 받은 파일의 저장 방식(색 수, 투명 칸, 흑백)을 그대로 쓴다. 풀어 둔 네 칸으로 저장하면 받은 파일보다 커진다
      const png = (adaptiveFiltering: boolean) => {
        const x = hasAlpha ? cut() : cut().removeAlpha();
        return (!hasAlpha && /^(b-w|grey16)$/.test(space ?? "") ? x.toColourspace("b-w") : x)
          .png({ compressionLevel: 9, adaptiveFiltering, ...(isPalette && { palette: true, colours: 2 ** bitsPerSample }) }).toBuffer();
      };
      // 단색은 줄 필터가 없는 쪽이, 색이 번지는 그림은 있는 쪽이 작다. 받은 파일보다 커졌을 때만 다시 저장해 작은 쪽을 쓴다
      const plain = await png(false);
      const tight = plain.length > sent.length ? await png(true) : plain;
      return { img: tight.length < plain.length ? tight : plain, ...size };
    }
    if (lossless) {
      const img = await cut().webp({ lossless: true }).toBuffer();
      if (img.length <= LOGO_MAX_BYTES) return { img, ...size };
    }
    // 원래보다 높은 품질로 저장하면 받은 파일보다 커진다. 한도를 넘으면 품질을 낮춘다
    let img = sent;
    for (const quality of [95, 85, 75, 60, 45, 30]) {
      img = await (mime === "image/webp" ? cut().webp({ quality }) : cut().jpeg({ quality, chromaSubsampling: quality > 80 ? "4:4:4" : "4:2:0" })).toBuffer();
      if (img.length <= LOGO_MAX_BYTES) break;
    }
    return { img, ...size };
  } catch {
    return LOGO_BROKEN;
  }
}
