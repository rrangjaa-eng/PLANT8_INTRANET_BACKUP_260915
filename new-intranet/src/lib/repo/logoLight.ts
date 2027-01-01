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

const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** 달라지는 곳이 이 비율을 넘으면 섞인 로고로 본다 */
const MIXED = 0.0005;
/** 어두운 색을 밝게 바꾸면 그림 속이 달라지는가: 맞닿은 두 색의 차이가 바뀌는 곳이 있는지 본다(흰 판 속 검은 글자, 색 판 속 흰 글자, 흰 점이 남은 글자).
 *  달라지는 곳이 없으면 바꿔도 모든 글자가 그대로 보인다: lightOf 는 비치지 않는 색이면 어느 색이든 메뉴와의 명암비를 3 이상으로 만든다 */
function breaks(d: Buffer, W: number, H: number): boolean {
  const was = new Float32Array(W * H), now = new Float32Array(W * H);
  for (let p = 0, i = 0; p < was.length; p++, i += 4) { was[p] = lum(d[i], d[i + 1], d[i + 2]); now[p] = lum(...lightOf(d[i], d[i + 1], d[i + 2])); }
  let all = 0, bad = 0;
  const pair = (p: number, q: number) => {
    if (Math.max(d[p * 4 + 3], d[q * 4 + 3]) < 128) return;
    all++;
    if (Math.min(d[p * 4 + 3], d[q * 4 + 3]) < 128) return;
    const x = contrast(was[p], was[q]), y = contrast(now[p], now[q]);
    if (Math.max(x, y) >= 1.5 && Math.max(x / y, y / x) > 1.25) bad++;
  };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { // 두 점 떨어진 곳과 견준다: 바로 옆은 번진 점이다
    if (x + 2 < W) pair(y * W + x, y * W + x + 2);
    if (y + 2 < H) pair(y * W + x, (y + 2) * W + x);
  }
  return bad > all * MIXED;
}

/** 진한 메뉴에서 보일 로고. 바탕까지 칠해진 네모 그림은 받은 그대로다(null). 어두운 색을 밝게 바꿔도 그림 속이 달라지지 않으면 그렇게 하고,
 *  달라지면 색을 건드리지 않고 흰 판에 올린다: 로그인·휴대폰·인쇄물의 밝은 바탕에서 보이는 모습과 같다.
 *  바꾸는 법을 고치면 lib/siteLogo.ts 의 LIGHT_VER 를 올린다: 주소가 그대로면 이미 받은 사람에게 1년 동안 옛 그림이 보인다 */
async function lighten(img: Buffer): Promise<Buffer | null> {
  const sharp = (await import("sharp")).default;
  sharp.cache(false);
  sharp.concurrency(1);
  const { data: d, info: { width: W, height: H } } = await sharp(img, { limitInputPixels: LOGO_MAX_PIXELS }).resize({ width: WIDTH, withoutEnlargement: true })
    .toColourspace("srgb").ensureAlpha().raw({ depth: "uchar" }).toBuffer({ resolveWithObject: true });
  const raw = { raw: { width: W, height: H, channels: 4 as const } };
  let solid = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i] > 245) solid++;
  if (solid >= W * H * 0.99) return null;
  if (!breaks(d, W, H)) {
    let changed = false;
    for (let i = 0; i < d.length; i += 4) {
      if (!d[i + 3] || lum(d[i], d[i + 1], d[i + 2]) >= SEEN) continue;
      [d[i], d[i + 1], d[i + 2]] = lightOf(d[i], d[i + 1], d[i + 2]);
      changed = true;
    }
    if (!changed) return null;
    return sharp(d, raw).png({ compressionLevel: 9 }).toBuffer();
  }
  const w = Math.max(1, Math.round(W * 0.92)), h = Math.max(1, Math.round(H * 0.92)), r = Math.round(Math.min(W, H) * 0.12);
  const inner = await sharp(d, raw).resize(w, h, { fit: "fill" }).png().toBuffer();
  const plate = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="${W}" height="${H}" rx="${r}" fill="#fff"/></svg>`);
  return sharp(plate).composite([{ input: inner, left: Math.round((W - w) / 2), top: Math.round((H - h) / 2) }]).png({ compressionLevel: 9 }).toBuffer();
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
