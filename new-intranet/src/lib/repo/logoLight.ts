/** 진한 메뉴 위에 놓을 밝은 로고. 회사 로고는 대개 흰 종이에 맞춘 검은 글자라 먹색 메뉴에서는 보이지 않는다 */
import { LOGO_MAX_PIXELS } from "../logoRules";
import { inTurn } from "./logoTrim";
import type { LogoImage } from "./logo";

/** 메뉴에서 보이는 폭(122px)의 네 배 */
const WIDTH = 488;
const lin = (v: number) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
const lum = (r: number, g: number, b: number) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
/** 메뉴 바탕(globals.css 의 --nav #1a1e1c)과의 명암비가 3 이상이 되는 밝기. 이보다 밝은 색은 그대로 둔다 */
const SEEN = 3 * (lum(0x1a, 0x1e, 0x1c) + 0.05) - 0.05;

/** 어두운 색 하나를 밝게: 검정·회색은 흰색으로, 색이 있는 것은 색을 남기고 옅게 */
export function lightOf(r: number, g: number, b: number): [number, number, number] {
  if (lum(r, g, b) >= SEEN) return [r, g, b];
  const top = Math.max(r, g, b), tint = top - Math.min(r, g, b);
  if (tint < 24) return [244, 247, 245];
  return [r, g, b].map((v) => Math.round(150 + 85 * (1 - (top - v) / tint))) as [number, number, number];
}

/** 이어진 덩어리 가운데 흰 부분이 이만큼 있으면 그대로도 보인다(흰 판 위의 글자, 색 판 위의 흰 글자) */
const WHITE_PART = 0.04;
/** 투명한 바탕의 로고에서, 이어진 덩어리마다 따로 보고 흰 부분이 없는 것만 밝게 바꾼다(색 판 속 흰 글자는 두고 옆의 검은 회사명은 바꾼다).
 *  바탕이 칠해졌거나(네모 판) 바꿀 덩어리가 없으면 null(받은 그림 그대로 쓴다).
 *  바꾸는 법을 고치면 lib/siteLogo.ts 의 LIGHT_VER 를 올린다: 주소가 그대로면 이미 받은 사람에게 1년 동안 옛 그림이 보인다 */
async function lighten(img: Buffer): Promise<Buffer | null> {
  const sharp = (await import("sharp")).default;
  sharp.cache(false);
  sharp.concurrency(1);
  const { data: d, info } = await sharp(img, { limitInputPixels: LOGO_MAX_PIXELS }).resize({ width: WIDTH, withoutEnlargement: true })
    .toColourspace("srgb").ensureAlpha().raw({ depth: "uchar" }).toBuffer({ resolveWithObject: true });
  const W = info.width, all = W * info.height;
  let solid = 0, turned = 0;
  for (let p = 0; p < all; p++) if (d[p * 4 + 3] > 245) solid++;
  if (solid >= all * 0.9) return null;
  const seen = new Uint8Array(all);
  for (let from = 0; from < all; from++) {
    if (seen[from] || !d[from * 4 + 3]) continue;
    const part = [from];
    let body = 0, white = 0;
    seen[from] = 1;
    for (let k = 0; k < part.length; k++) {
      const p = part[k], i = p * 4, x = p % W;
      if (d[i + 3] > 127) { body++; if (Math.min(d[i], d[i + 1], d[i + 2]) >= 225) white++; }
      for (const q of [x > 0 ? p - 1 : -1, x < W - 1 ? p + 1 : -1, p - W, p + W]) if (q >= 0 && q < all && !seen[q] && d[q * 4 + 3]) { seen[q] = 1; part.push(q); }
    }
    if (body && white >= body * WHITE_PART) continue;
    turned++;
    for (const p of part) { const i = p * 4; [d[i], d[i + 1], d[i + 2]] = lightOf(d[i], d[i + 1], d[i + 2]); }
  }
  if (!turned) return null;
  return sharp(d, { raw: { width: info.width, height: info.height, channels: 4 } }).png({ compressionLevel: 9 }).toBuffer();
}

/** 로고는 하나뿐이라 마지막에 만든 것만 기억한다 */
let made: { hash: string; out: Promise<{ img: Buffer; mime: string }> } | null = null;
export function lightLogo(x: LogoImage) {
  if (made?.hash !== x.hash) {
    const out = inTurn(() => lighten(x.img)).then((img) => (img ? { img, mime: "image/png" } : x));
    const mine = { hash: x.hash, out };
    made = mine;
    out.catch(() => { if (made === mine) made = null; });
  }
  return made!.out;
}
