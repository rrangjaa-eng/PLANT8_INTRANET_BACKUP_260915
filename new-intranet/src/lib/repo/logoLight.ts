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

/** 메뉴에서 보일 세 모습: 받은 그림 그대로, 어두운 색만 밝게, 색은 그대로 두고 흰 판 위에.
 *  gain: 앞의 모습보다 이만큼 더 보여야 고른다. 흰 판은 메뉴에서 가장 튀므로 뚜렷이 나을 때만 쓴다 */
type Look = { color: (r: number, g: number, b: number) => [number, number, number]; ground: [number, number, number]; gain: number };
const asIs = (r: number, g: number, b: number): [number, number, number] => [r, g, b];
const LOOKS: Look[] = [{ color: asIs, ground: [0x1a, 0x1e, 0x1c], gain: 0 }, { color: lightOf, ground: [0x1a, 0x1e, 0x1c], gain: 0.005 }, { color: asIs, ground: [255, 255, 255], gain: 0.15 }];
const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** 이보다 옅은 점은 투명한 곳으로 본다 / 경계가 이보다 적은 조각은 글자가 아니라 티끌이다 / 판 속 글자의 무게 */
const FAINT = 20, SPECK = 16, INNER = 0.8;

/** 이어진 조각(글자 하나, 동그라미와 그 안의 글자)마다 번호를 붙인다. 0은 투명한 곳. most: 조각마다 가장 진한 정도 */
function pieces(d: Buffer, W: number, H: number) {
  const of = new Int32Array(W * H), most = [0], todo: number[] = [];
  for (let s = 0; s < of.length; s++) {
    if (of[s] || d[s * 4 + 3] < FAINT) continue;
    const k = most.push(0) - 1;
    of[s] = k;
    todo.push(s);
    while (todo.length) {
      const p = todo.pop()!, x = p % W;
      if (d[p * 4 + 3] > most[k]) most[k] = d[p * 4 + 3];
      for (const q of [x > 0 ? p - 1 : -1, x < W - 1 ? p + 1 : -1, p - W, p + W]) if (q >= 0 && q < of.length && !of[q] && d[q * 4 + 3] >= FAINT) { of[q] = k; todo.push(q); }
    }
  }
  return { of, most };
}

/** 진한 메뉴에서 가장 잘 보이는 모습을 고른다. 로고의 종류를 짐작하지 않고, 받은 그림에 있는 경계(모양과 투명한 곳, 색과 색)가
 *  모습마다 얼마나 보이는지(명암비 1이면 0, 3이면 1)를 조각마다 재어,
 *  (판 속에 글자가 든 조각은 판의 테두리보다 속의 글자를 무겁게 본다. 판은 메뉴에 묻혀도 글자는 읽힌다) 가장 안 보이는 조각이 가장 잘 보이는 모습을 쓴다.
 *  평균으로 고르면 큰 그림이 작은 회사명을 덮는다. 차이가 작으면 앞의 것(덜 바꾼 것)이다.
 *  바꾸는 법을 고치면 lib/siteLogo.ts 의 LIGHT_VER 를 올린다: 주소가 그대로면 이미 받은 사람에게 1년 동안 옛 그림이 보인다 */
function bestLook(d: Buffer, W: number, H: number): number {
  const { of, most } = pieces(d, W, H);
  // 점마다 메뉴에서의 밝기. 글자 가장자리의 번진 점은 그 조각의 진한 점처럼 본다: 둥근 모양이 흐린 것으로 재어지지 않게
  const seen = LOOKS.map(({ color, ground }) => {
    const l = new Float32Array(W * H);
    for (let p = 0, i = 0; p < l.length; p++, i += 4) {
      const a = most[of[p]] / 255, c = color(d[i], d[i + 1], d[i + 2]);
      l[p] = lum(c[0] * a + ground[0] * (1 - a), c[1] * a + ground[1] * (1 - a), c[2] * a + ground[2] * (1 - a));
    }
    return l;
  });
  const bare = LOOKS.map(({ ground }) => lum(...ground));
  const own = new Float32Array(W * H);
  for (let p = 0, i = 0; p < own.length; p++, i += 4) own[p] = lum(d[i], d[i + 1], d[i + 2]);
  // 조각마다 두 칸: 바깥 테두리(k*2), 속의 색과 색(k*2+1)
  const n = new Float64Array(most.length * 2), sum = LOOKS.map(() => new Float64Array(most.length * 2));
  const pair = (p: number, q: number) => {
    const strong = d[p * 4 + 3] >= d[q * 4 + 3] ? p : q, k = of[strong], half = most[k] / 2;
    if (!k) return;
    const shape = Math.abs(d[p * 4 + 3] - d[q * 4 + 3]) >= half;
    if (!shape && Math.min(d[p * 4 + 3], d[q * 4 + 3]) < half) return;
    const need = shape ? 3 : Math.min(3, contrast(own[p], own[q]));
    if (need < 1.5) return;
    const at = k * 2 + (shape ? 0 : 1);
    n[at]++;
    seen.forEach((l, i) => { sum[i][at] += Math.min(1, (contrast(l[strong], shape ? bare[i] : l[p + q - strong]) - 1) / (need - 1)); });
  };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { // 두 점 떨어진 곳과 견준다: 바로 옆은 글자 가장자리의 번진 점이다
    if (x + 2 < W) pair(y * W + x, y * W + x + 2);
    if (y + 2 < H) pair(y * W + x, (y + 2) * W + x);
  }
  const worst = sum.map((v) => most.reduce((low, _, k) => {
    const o = n[k * 2], i = n[k * 2 + 1];
    if (o + i < SPECK) return low;
    const inner = i < (o + i) * 0.1 ? 0 : o ? INNER : 1; // 속의 색이 얼마 없으면 판이 아니라 글자다
    return Math.min(low, (o ? (v[k * 2] / o) * (1 - inner) : 0) + (i ? (v[k * 2 + 1] / i) * inner : 0));
  }, 1));
  return worst.reduce((best, v, k) => (v > worst[best] + LOOKS[k].gain ? k : best), 0);
}

async function lighten(img: Buffer): Promise<Buffer | null> {
  const sharp = (await import("sharp")).default;
  sharp.cache(false);
  sharp.concurrency(1);
  const { data: d, info: { width: W, height: H } } = await sharp(img, { limitInputPixels: LOGO_MAX_PIXELS }).resize({ width: WIDTH, withoutEnlargement: true })
    .toColourspace("srgb").ensureAlpha().raw({ depth: "uchar" }).toBuffer({ resolveWithObject: true });
  const raw = { raw: { width: W, height: H, channels: 4 as const } };
  const look = bestLook(d, W, H);
  if (look === 0) return null;
  if (look === 1) {
    for (let i = 0; i < d.length; i += 4) if (d[i + 3]) [d[i], d[i + 1], d[i + 2]] = lightOf(d[i], d[i + 1], d[i + 2]);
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
