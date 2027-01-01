/** 회사 로고: 시스템 설정에서 업로드한 이미지가 로그인 화면·위 띠·인쇄물에 함께 보인다. 이미지와 설정 값은 늘 함께 바뀐다 */
import fs from "node:fs";
import path from "node:path";
import sharp, { type Sharp } from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("@/assets/logo.png", () => ({ default: { src: "/basic.png", width: 1701, height: 298 } }));
vi.mock("@/assets/logo-light.png", () => ({ default: { src: "/basic-light.png", width: 488, height: 85 } }));
import { exec, one } from "@/lib/db";
import { STALE_LOGO } from "@/lib/ver";
import { dbUp } from "./dbUp";
import { checkLogo, imageSize, LOGO_ACCEPT, LOGO_BIG, LOGO_BROKEN, LOGO_MAX_BYTES, LOGO_MIN_WIDTH, LOGO_TYPE, logoShape, logoText, readLogoKey } from "@/lib/logoRules";
import { lightLogo, lightOf } from "@/lib/repo/logoLight";
import { logoFrom, readLogo, storeLogo } from "@/lib/repo/logo";
import { saveSettings, forgetSettings, getSettings, settingsVer } from "@/lib/settings";
import { SECTION_KEYS } from "@/lib/settingsRules";
import { logoOf } from "@/lib/siteLogo";
import { GET } from "@/app/logo/route";

const ROOT = path.resolve(__dirname, "..");
const basic = fs.readFileSync(path.join(ROOT, "src/assets/logo.png"));
/** 크기만 바꾼 PNG(그림 자료 없이 머리와 끝 표시만) */
const png = (w: number, h: number, before = "") => {
  const b = Buffer.alloc(33 + (before ? 12 : 0) + 12);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b);
  b.writeUInt32BE(13, 8); b.write("IHDR", 12); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
  if (before) b.write(before, 37);
  b.write("IDAT", 37 + (before ? 12 : 0));
  return Buffer.concat([b, Buffer.from([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82])]);
};
const webp = (kind: string, fill: (b: Buffer) => void) => {
  const b = Buffer.alloc(40);
  b.write("RIFF"); b.write("WEBP", 8); b.write(kind, 12); fill(b);
  return b;
};

describe("받는 파일", () => {
  it("형식마다 머리 바이트에서 크기를 읽는다", () => {
    expect(imageSize(basic)).toEqual({ w: 1701, h: 298 });
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xc4, 0, 3, 9, 0xff, 0xc2, 0, 17, 8, 0, 90, 2, 88, 3]);
    expect(imageSize(jpg)).toEqual({ w: 600, h: 90 });
    expect(imageSize(webp("VP8X", (b) => { b.writeUIntLE(599, 24, 3); b.writeUIntLE(89, 27, 3); }))).toEqual({ w: 600, h: 90 });
    expect(imageSize(webp("VP8L", (b) => { b[20] = 0x2f; b.writeUInt32LE(599 | (89 << 14), 21); }))).toEqual({ w: 600, h: 90 });
    expect(imageSize(webp("VP8 ", (b) => { b.writeUInt16LE(600, 26); b.writeUInt16LE(90, 28); }))).toEqual({ w: 600, h: 90 });
  });
  it("SVG·PDF·이름만 PNG 인 파일, 깨진 파일은 받지 않는다", () => {
    expect(checkLogo(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>'))).toBe(LOGO_TYPE);
    expect(checkLogo(Buffer.from("%PDF-1.7 ..."))).toBe(LOGO_TYPE);
    expect(checkLogo(png(600, 90).subarray(0, 12))).toBe(LOGO_BROKEN);
    expect(checkLogo(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe(LOGO_BROKEN); // 길이가 0 인 조각에서 돌지 않는다
    expect(LOGO_ACCEPT).not.toMatch(/svg|pdf/);
  });
  it("받다가 끊겨 뒤가 잘린 파일은 받지 않는다(머리만 멀쩡하면 빈 그림으로 저장되었다)", () => {
    for (const n of [60, 1000, basic.length - 1]) expect(checkLogo(basic.subarray(0, n)), String(n)).toBe(LOGO_BROKEN);
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 90, 2, 88, 3, 1, 2, 3]);
    expect(checkLogo(jpg)).toBe(LOGO_BROKEN);
    expect(checkLogo(Buffer.concat([jpg, Buffer.from([0xff, 0xd9, 0])]))).toEqual({ mime: "image/jpeg", w: 600, h: 90 });
    const w = webp("VP8L", (b) => { b[20] = 0x2f; b.writeUInt32LE(599 | (89 << 14), 21); });
    w.writeUInt32LE(w.length - 8, 4);
    expect(checkLogo(w)).toEqual({ mime: "image/webp", w: 600, h: 90 });
    expect(checkLogo(w.subarray(0, 35))).toBe(LOGO_BROKEN);
  });
  it("크기·비율·움직이는 이미지·용량을 막고, 알맞은 것은 받는다", () => {
    expect(checkLogo(basic)).toEqual({ mime: "image/png", w: 1701, h: 298 });
    expect(logoShape(LOGO_MIN_WIDTH - 1, 100)).toMatch(/작아/);
    expect(logoShape(LOGO_MIN_WIDTH, 100)).toBeNull();
    expect(logoShape(1300, 100)).toMatch(/길쭉/);
    expect(logoShape(500, 1100)).toMatch(/길쭉/);
    expect(checkLogo(png(2001, 1000))).toMatch(/너무 큽니다.*200만/); // 한 변만 보면 5000×5000 을 풀다가 서버 메모리를 넘긴다
    expect(checkLogo(png(2800, 700))).toMatchObject({ w: 2800 });
    expect(checkLogo(png(600, 90, "acTL"))).toMatch(/움직이는/);
    expect(checkLogo(Buffer.concat([png(600, 90), Buffer.alloc(LOGO_MAX_BYTES)]))).toBe(LOGO_BIG);
    expect(LOGO_MAX_BYTES).toBeLessThan(1024 * 1024); // 저장 동작이 받는 크기(Next 기본 1MB)를 넘으면 안내 없이 끊긴다
  });
  it("모양이 다른 설정 값은 기본 로고로 본다", () => {
    for (const v of ["", "x", "0123456789abcdef:0x10", "../../etc:1x1"]) expect(logoOf({ logo: v, siteName: "가" })).toEqual({ src: "/basic.png", light: "/basic-light.png", width: 1701, height: 298, name: "가" });
    expect(readLogoKey("0123456789abcdef:600x90")).toEqual({ hash: "0123456789abcdef", w: 600, h: 90 });
    expect(logoText("0123456789abcdef:600x90")).not.toBe(logoText("1123456789abcdef:600x90"));
  });
});

/** 바탕 w×h 의 (x, y)에 색칠한 네모(글자 자리)를 놓은 그림 */
const art = (w: number, h: number, bg: string | { r: number; g: number; b: number; alpha: number }, x: number, y: number, bw: number, bh: number, ink: string | { r: number; g: number; b: number; alpha: number } = "#005446") =>
  sharp({ create: { width: w, height: h, channels: 4, background: bg } })
    .composite([{ input: { create: { width: bw, height: bh, channels: 4, background: ink } }, left: x, top: y }]);
const CLEAR = { r: 0, g: 0, b: 0, alpha: 0 };
const send = (b: Buffer) => logoFrom(new File([new Uint8Array(b)], "로고.png"));
const sizeOf = async (b: Buffer) => { const x = await send(b); return { ...imageSize(x.img), key: x.key.split(":")[1], mime: x.mime }; };

describe("업로드한 로고의 빈 여백", () => {
  it("투명한 여백과 흰 여백을 형식마다 잘라 내고, 설정 값의 크기도 자른 크기다", async () => {
    const cut = { w: 600, h: 100, key: "600x100" };
    expect(await sizeOf(await art(1000, 500, CLEAR, 100, 200, 600, 100).png().toBuffer())).toEqual({ ...cut, mime: "image/png" });
    expect(await sizeOf(await art(1000, 500, CLEAR, 100, 200, 600, 100).webp({ lossless: true }).toBuffer())).toEqual({ ...cut, mime: "image/webp" });
    expect(await sizeOf(await art(1000, 500, "#fff", 100, 200, 600, 100).removeAlpha().png().toBuffer())).toEqual({ ...cut, mime: "image/png" });
    const jpg = await sizeOf(await art(1000, 500, "#fff", 104, 200, 600, 104).removeAlpha().jpeg({ quality: 80 }).toBuffer());
    expect(jpg.mime).toBe("image/jpeg");
    expect(Math.abs(jpg.w! - 600)).toBeLessThanOrEqual(4);
    expect(Math.abs(jpg.h! - 104)).toBeLessThanOrEqual(4);
  });
  it("흰 글씨·검은 글씨·흑백·색을 줄인 그림·16비트·CMYK 도 글자를 잘라 먹지 않는다", async () => {
    const cut = { w: 600, h: 100 };
    for (const ink of ["#fff", "#000"]) expect(await sizeOf(await art(1000, 500, CLEAR, 100, 200, 600, 100, ink).png().toBuffer()), ink).toMatchObject(cut);
    const clear = () => art(1000, 500, CLEAR, 100, 200, 600, 100, "#000"), white = () => art(1000, 500, "#fff", 100, 200, 600, 100, "#000").removeAlpha();
    const flat = async (x: Sharp) => sharp(await x.png().toBuffer());
    expect(await sizeOf(await (await flat(clear())).toColourspace("b-w").png().toBuffer())).toMatchObject(cut);
    expect(await sizeOf(await (await flat(white())).toColourspace("b-w").png().toBuffer())).toMatchObject(cut);
    expect(await sizeOf(await (await flat(clear())).toColourspace("rgb16").png().toBuffer())).toMatchObject(cut);
    expect(await sizeOf(await (await flat(white())).toColourspace("rgb16").png().toBuffer())).toMatchObject(cut);
    expect(await sizeOf(await (await flat(clear())).png({ palette: true }).toBuffer())).toMatchObject(cut);
    const few = await send(await (await flat(clear())).png({ palette: true }).toBuffer());
    expect((await sharp(few.img).metadata()).isPalette, "색을 줄인 PNG 는 줄인 채로").toBeTruthy();
    const cmyk = await sizeOf(await (await flat(white())).toColourspace("cmyk").jpeg({ quality: 95 }).toBuffer());
    expect(Math.abs(cmyk.w! - 600)).toBeLessThanOrEqual(4);
  });
  it("자른 뒤에도 색과 투명한 바탕이 그대로다", async () => {
    const x = await send(await art(1000, 500, CLEAR, 100, 200, 600, 100).composite([
      { input: { create: { width: 600, height: 10, channels: 4, background: "#005446" } }, left: 100, top: 200 },
      { input: { create: { width: 600, height: 10, channels: 4, background: "#005446" } }, left: 100, top: 290 }]).png().toBuffer());
    const d = await sharp(x.img).raw().toBuffer();
    expect([...d.subarray(0, 4)]).toEqual([0, 0x54, 0x46, 255]);
    expect(d[(50 * 600 + 300) * 4 + 3]).toBe(0);
  });
  it("자를 것이 없거나 바탕에 색이 있으면 받은 파일 그대로 둔다", async () => {
    const blue = await art(800, 200, "#2a5fb0", 300, 80, 200, 40, "#fff").removeAlpha().png().toBuffer();
    expect((await send(basic)).img.equals(basic)).toBe(true);
    expect((await send(blue)).img.equals(blue)).toBe(true);
  });
  it("옆으로 돌려 적힌 사진은 보이는 방향으로 저장한다", async () => {
    const side = await art(300, 900, "#fff", 0, 0, 300, 900).removeAlpha().withMetadata({ orientation: 6 }).jpeg().toBuffer();
    expect(await sizeOf(side)).toMatchObject({ w: 900, h: 300 });
  });
  it("여백을 뺀 크기로 막는다: 파일은 커도 로고가 작으면 막고, 여백 때문에 길쭉한 것은 받는다", async () => {
    await expect(send(await art(500, 300, CLEAR, 80, 120, 340, 60).png().toBuffer())).rejects.toThrow(/작아.*340×60.*400픽셀/);
    await expect(send(await art(144, 36, CLEAR, 6, 5, 134, 27).png().toBuffer())).rejects.toThrow(/134×27/);
    expect(await sizeOf(await art(700, 1600, CLEAR, 50, 700, 600, 100).png().toBuffer())).toMatchObject({ w: 600, h: 100 });
  });
  it("투명한 곳이 조금 있어도 흰 바탕이면 흰 여백을 자르고, 투명한 바탕의 흰 글씨와 안이 빈 흰 테두리는 그대로 둔다", async () => {
    const hole = (x: Sharp, w: number, h: number) => x.composite([
      { input: { create: { width: 600, height: 100, channels: 4, background: "#005446" } }, left: 100, top: 200 },
      { input: Buffer.from(`<svg width="${w}" height="${h}"><rect width="${w}" height="${h}" rx="40" fill="#fff"/></svg>`), blend: "dest-in" }]);
    const card = () => sharp({ create: { width: 1000, height: 500, channels: 4, background: "#fff" } });
    expect(await sizeOf(await hole(card(), 1000, 500).png().toBuffer())).toMatchObject({ w: 600, h: 100 });
    const dot = art(1000, 500, "#fff", 100, 200, 300, 100).composite([
      { input: { create: { width: 300, height: 100, channels: 4, background: "#005446" } }, left: 100, top: 200 },
      { input: { create: { width: 1, height: 1, channels: 4, background: "#fff" } }, left: 0, top: 0, blend: "dest-out" }]);
    await expect(send(await dot.png().toBuffer())).rejects.toThrow(/300×100/);
    const frame = await sharp({ create: { width: 700, height: 300, channels: 4, background: CLEAR } }).composite([
      { input: Buffer.from('<svg width="700" height="300"><rect x="55" y="55" width="590" height="190" fill="none" stroke="#fff" stroke-width="10"/><rect x="200" y="100" width="300" height="100" fill="#005446"/></svg>') }]).png().toBuffer();
    expect(await sizeOf(frame)).toMatchObject({ w: 600, h: 200 });
  });
  it("아주 옅은 회색 띠와 옅은 회색 바탕은 흰 여백으로 보지 않는다", async () => {
    const band = (bg: string) => sharp({ create: { width: 1000, height: 500, channels: 3, background: bg } }).composite([
      { input: { create: { width: 600, height: 100, channels: 3, background: "#005446" } }, left: 200, top: 100 },
      { input: { create: { width: 800, height: 40, channels: 3, background: "#ebebeb" } }, left: 100, top: 300 }]);
    expect(await sizeOf(await band("#fff").png().toBuffer())).toMatchObject({ w: 800, h: 240 });
    const jpg = await sizeOf(await band("#fff").jpeg({ quality: 90 }).toBuffer());
    expect(Math.abs(jpg.w! - 800)).toBeLessThanOrEqual(16);
    // 손실 압축도 얼룩(10 이내)보다 진한 옅은 회색 판은 로고로 본다
    const plate = sharp({ create: { width: 1000, height: 500, channels: 3, background: "#fff" } }).composite([
      { input: { create: { width: 800, height: 304, channels: 3, background: "#f0f0f0" } }, left: 96, top: 96 },
      { input: { create: { width: 600, height: 100, channels: 3, background: "#005446" } }, left: 200, top: 200 }]);
    for (const x of [await plate.clone().webp({ quality: 80 }).toBuffer(), await plate.clone().jpeg({ quality: 80 }).toBuffer()]) expect(Math.abs((await sizeOf(x)).w! - 800)).toBeLessThanOrEqual(16);
    for (const x of [await band("#f0f0f0").png().toBuffer(), await band("#f0f0f0").jpeg({ quality: 90 }).toBuffer()]) expect((await send(x)).img.equals(x)).toBe(true);
  });
  it("질감이 있는 JPG 는 자른 뒤에도 한도 안으로 저장하고, 무손실 WebP 는 무손실로 저장한다", async () => {
    const noise = await sharp({ create: { width: 1900, height: 900, channels: 3, background: "#888", noise: { type: "gaussian", mean: 128, sigma: 30 } } }).png().toBuffer();
    const jpg = await sharp({ create: { width: 1980, height: 980, channels: 3, background: "#fff" } }).composite([{ input: noise, left: 40, top: 40 }]).jpeg({ quality: 45 }).toBuffer();
    expect(jpg.length).toBeLessThan(LOGO_MAX_BYTES);
    expect((await sharp(jpg).extract({ left: 40, top: 40, width: 1900, height: 900 }).jpeg({ quality: 95, chromaSubsampling: "4:4:4" }).toBuffer()).length).toBeGreaterThan(LOGO_MAX_BYTES);
    expect((await send(jpg)).img.length).toBeLessThanOrEqual(LOGO_MAX_BYTES);
    const webp = await art(1000, 500, "#fff", 100, 200, 600, 100, "#d02040").webp({ lossless: true }).toBuffer();
    const x = await send(webp);
    expect(x.img.includes("VP8L")).toBe(true);
    expect([...(await sharp(x.img).removeAlpha().raw().toBuffer()).subarray(0, 3)]).toEqual([0xd0, 0x20, 0x40]);
  });
  it("색이 번지는 PNG 도 자른 뒤에 받은 파일보다 커지지 않는다", async () => {
    const [w, h] = [1160, 560], d = Buffer.alloc(w * h * 4);
    for (let i = 0; i < w * h; i++) d.set([(i % w) / 5, Math.floor(i / w) / 3, 90 + 60 * Math.sin(((i % w) + i / w) / 70), 255], i * 4);
    const sent = await sharp(d, { raw: { width: w, height: h, channels: 4 } }).extend({ top: 20, bottom: 20, left: 20, right: 20, background: CLEAR }).png({ adaptiveFiltering: true, compressionLevel: 9 }).toBuffer();
    const plain = await sharp(d, { raw: { width: w, height: h, channels: 4 } }).png({ compressionLevel: 9 }).toBuffer();
    expect(plain.length).toBeGreaterThan(sent.length);
    expect((await send(sent)).img.length).toBeLessThanOrEqual(sent.length);
    // 투명 칸이 없거나 흑백·16색인 PNG 는 그 방식대로 저장한다
    const flat = () => sharp(sent).flatten({ background: "#fff" });
    for (const [x, want] of [[flat(), { channels: 3 }], [flat().toColourspace("b-w"), { channels: 1 }]] as const) {
      const b = await x.png({ adaptiveFiltering: true, compressionLevel: 9 }).toBuffer(), got = (await send(b)).img;
      expect(await sharp(got).metadata()).toMatchObject({ ...want, width: 1160, height: 560 });
      expect(got.length).toBeLessThanOrEqual(b.length);
    }
    const few = await flat().png({ palette: true, colours: 16, compressionLevel: 9 }).toBuffer();
    expect(await sharp((await send(few)).img).metadata()).toMatchObject({ isPalette: true, bitsPerSample: 4 });
  });
  it("이미지 부품이 고장 난 것은 파일 탓으로 안내하지 않는다", () => {
    const src = fs.readFileSync(path.join(ROOT, "src/lib/repo/logoTrim.ts"), "utf8");
    expect(src.indexOf('import("sharp")')).toBeLessThan(src.indexOf("  try {"));
  });
  it("비어 있거나 그림 자료가 깨진 파일은 까닭을 알리고 막는다", async () => {
    await expect(send(await art(600, 200, CLEAR, 0, 0, 1, 1, CLEAR).png().toBuffer())).rejects.toThrow(/보이는 내용이 없습니다/);
    await expect(send(await art(600, 200, "#fff", 0, 0, 1, 1, "#fff").removeAlpha().png().toBuffer())).rejects.toThrow(/보이는 내용이 없습니다/);
    await expect(send(png(600, 90))).rejects.toThrow(LOGO_BROKEN);
  });
  it("작은 파일은 보내기 전에도 같은 기준으로 막는다", () => {
    const src = fs.readFileSync(path.join(ROOT, "src/components/LogoPicker.tsx"), "utf8");
    expect(src).toContain("w < LOGO_MIN_WIDTH) block(logoSmall(`${w}×${h}`))");
  });
});

describe("진한 메뉴 위의 밝은 로고", () => {
  const light = async (img: Buffer) => { const x = { hash: String(img.length) + Math.random(), mime: "image/png", img }; return { x, out: await lightLogo(x) }; };
  const lum = (c: number[]) => c.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
  it("어떤 색이든 먹색 메뉴에서 읽히고(명암비 3 이상), 이미 밝은 색은 그대로 둔다", () => {
    const nav = /--nav: #([0-9a-f]{6});/.exec(fs.readFileSync(path.join(ROOT, "src/app/globals.css"), "utf8"))![1];
    const back = lum([0, 2, 4].map((i) => parseInt(nav.slice(i, i + 2), 16))) + 0.05;
    for (let r = 0; r < 256; r += 15) for (let g = 0; g < 256; g += 15) for (let b = 0; b < 256; b += 15) expect((lum(lightOf(r, g, b)) + 0.05) / back, `${r},${g},${b}`).toBeGreaterThanOrEqual(2.99);
    expect(lightOf(255, 210, 0)).toEqual([255, 210, 0]);
    const [r, g, b] = lightOf(0, 0x54, 0x46);
    expect(g).toBeGreaterThan(b); expect(b).toBeGreaterThan(r); // 초록은 초록으로 남는다
  });
  it("투명한 바탕의 로고는 밝게 만들고, 바탕이 칠해진 로고는 받은 그림 그대로 쓴다", async () => {
    const a = await light(await art(600, 100, CLEAR, 10, 10, 200, 50, "#000000").png().toBuffer());
    const { data, info } = await sharp(a.out.img).raw().toBuffer({ resolveWithObject: true });
    const at = (x: number, y: number) => [...data.subarray((y * info.width + x) * 4, (y * info.width + x) * 4 + 4)];
    expect([info.width, at(60, 30), at(400, 30)[3]]).toEqual([488, [244, 247, 245, 255], 0]);
    const w = await light(await art(600, 100, "#ffffff", 10, 10, 200, 50).png().toBuffer());
    expect(w.out).toBe(w.x);
  });
  it("저장소의 기본 밝은 로고는 기본 로고에서 만든 것과 같다", async () => {
    const px = (b: Buffer) => sharp(b).ensureAlpha().raw().toBuffer();
    expect((await px((await light(basic)).out.img)).equals(await px(fs.readFileSync(path.join(ROOT, "src/assets/logo-light.png"))))).toBe(true);
  });
  it("밝은 로고는 먹색 자리에서만 쓴다: 휴대폰 위 띠·로그인·인쇄물은 원래 로고", () => {
    const src = fs.readFileSync(path.join(ROOT, "src/components/SiteLogo.tsx"), "utf8");
    expect(src).toContain("<source media={PHONE_QUERY} srcSet={logo.src}");
  });
});

describe("회사 이름은 로고 부품과 설정 값으로만 보인다", () => {
  it("화면 파일에 회사 이름을 글자로 박지 않는다", () => {
    const files = ["src/components", "src/app"].flatMap((d) => fs.readdirSync(path.join(ROOT, d), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx")).map((f) => path.join(d, f)));
    const bad = files.filter((f) => /PLANT8/.test(fs.readFileSync(path.join(ROOT, f), "utf8").replace(/\/\*[\s\S]*?\*\/|(^|\s)\/\/.*$/gm, "")));
    expect(files.length).toBeGreaterThan(50);
    expect(bad).toEqual([]);
  });
});

describe("글자 이름이 자리를 넘지 않는다", () => {
  const css = fs.readFileSync(path.join(ROOT, "src/app/globals.css"), "utf8");
  it("로그인 화면의 머리는 로고뿐이다", () => {
    const src = fs.readFileSync(path.join(ROOT, "src/app/login/page.tsx"), "utf8");
    expect(/<h1 className="brand">(.*?)<\/h1>/s.exec(src)?.[1]).toBe("<SiteLogo logo={logoOf(st)} />");
  });
  it("접힌 메뉴의 왼쪽 위에는 아무 글자도 없다(12-31 사용자 결정). 휴대폰은 메뉴를 접어 두었어도 로고가 보인다", () => {
    expect(fs.readFileSync(path.join(ROOT, "src/app/(app)/layout.tsx"), "utf8")).toContain('<Link className="logo" href={HOME}><SiteLogo logo={logoOf(st)} light /></Link>');
    expect(css).toContain('.shell[data-rail="mini"] .topbar .logo .site-logo, .shell[data-rail="mini"] .topbar .logo .site-name { opacity: 0; }');
    expect(css).toContain('.shell[data-rail="mini"] .topbar .logo :is(.site-logo, .site-name) { opacity: 1; }');
  });
  it("인쇄물 머리에서 로고와 제목은 제목의 글자 사이보다 뚜렷이(다섯 배 넘게) 떨어진다", () => {
    const gap = Number(/\.pr-name \{[^}]*gap: (\d+)pt/.exec(css)?.[1]), h1 = /\.pr-title h1 \{ font-size: (\d+)pt;[^}]*letter-spacing: ([\d.]+)em/.exec(css)!;
    expect(gap).toBeGreaterThan(5 * Number(h1[1]) * Number(h1[2]));
  });
  it("인쇄물 머리의 이름은 띄어쓰기가 없어도 종이 폭에서 줄을 바꾼다", () => {
    expect(css).toMatch(/\.pr-name > \.site-name \{[^}]*min-width: 0; overflow-wrap: anywhere;/);
  });
});

describe("저장", () => {
  it("겹쳐 막힌 안내는 다시 채웠다고 하지 않는다(파일 칸은 다시 채울 수 없다)", () => {
    expect(STALE_LOGO).not.toMatch(/채웠/);
    expect(fs.readFileSync(path.join(ROOT, "src/app/(app)/settings/actions.ts"), "utf8")).toMatch(/stale: sec === "logo" \? STALE_LOGO : undefined/);
  });
  const actor = { neo_id: "__t_logo", neo_name: "시험" };
  let up = false, set: { v: string } | undefined, was: Awaited<ReturnType<typeof readLogo>>;
  beforeAll(async () => {
    up = await dbUp();
    if (!up) return;
    set = await one("SELECT v FROM app_setting WHERE k = 'logo'");
    was = await readLogo();
    await exec("DELETE FROM app_setting WHERE k = 'logo'");
    await exec("DELETE FROM app_logo");
    forgetSettings();
  });
  afterAll(async () => {
    if (!up) return;
    await exec("DELETE FROM app_setting WHERE k = 'logo'");
    await exec("DELETE FROM app_logo");
    if (set) await exec("INSERT INTO app_setting (k, v, updated_at, updated_by) VALUES ('logo', ?, NOW(), 'restore')", [set.v]);
    if (was) await exec("INSERT INTO app_logo (id, hash, mime, img, updated_at) VALUES (1, ?, ?, ?, NOW())", [was.hash, was.mime, was.img]);
    await exec("DELETE FROM app_audit_log WHERE actor_id = ?", [actor.neo_id]);
    forgetSettings();
  });
  const upload = async (b: Buffer, seen: string | null = null) => {
    const x = await logoFrom(new File([new Uint8Array(b)], "로고.png"));
    return saveSettings({ logo: x.key }, actor, (c) => storeLogo(c, x).then(() => {}), seen === null ? null : { keys: SECTION_KEYS.logo, ver: seen });
  };
  const get = (v = "", on = "") => GET(new Request(`http://x/logo?v=${v}${on && `&on=${on}`}`));

  it("업로드하면 그 이미지가 나오고, 되돌리면 이미지도 지워져 기본 로고로 간다. 기록에 전후가 남는다", async (ctx) => {
    if (!up) return ctx.skip();
    expect((await get()).headers.get("location")).toBe("/basic.png");
    expect((await get("", "dark")).headers.get("location")).toBe("/basic-light.png");
    expect(await upload(basic)).toEqual(["logo"]);
    const st = await getSettings(), x = readLogoKey(st.logo)!;
    expect(logoOf(st)).toMatchObject({ src: `/logo?v=${x.hash}`, width: 1701, height: 298 });
    const r = await get(x.hash);
    expect(Buffer.from(await r.arrayBuffer()).equals(basic)).toBe(true);
    expect([r.headers.get("content-type"), r.headers.get("cache-control")]).toEqual(["image/png", "public, max-age=31536000, immutable"]);
    const d = await get(x.hash, "dark");
    expect([d.headers.get("content-type"), imageSize(new Uint8Array(await d.arrayBuffer()))]).toEqual(["image/png", { w: 488, h: 85 }]);
    expect((await get("0000000000000000")).headers.get("cache-control")).toBe("no-store"); // 예전 화면: 지금 로고를 받되 보관하지 않는다
    await saveSettings({ logo: "" }, actor, (c) => storeLogo(c, null).then(() => {}), null);
    expect(await readLogo()).toBeUndefined();
    expect((await get(x.hash)).status).toBe(307);
    const last = await one<{ detail: string }>("SELECT detail FROM app_audit_log WHERE actor_id = ? ORDER BY id DESC LIMIT 1", [actor.neo_id]);
    expect(last?.detail).toContain("기본 로고");
    expect(last?.detail).toContain("업로드한 로고");
  });
  it("남이 먼저 바꿨으면 저장하지 않고 이미지도 그대로다", async (ctx) => {
    if (!up) return ctx.skip();
    const seen = settingsVer(await getSettings(), SECTION_KEYS.logo);
    await upload(basic);
    const now = (await readLogo())!.hash;
    await expect(upload(await art(600, 90, CLEAR, 0, 0, 600, 90).png().toBuffer(), seen)).rejects.toThrow(STALE_LOGO.slice(0, 10));
    expect((await readLogo())!.hash).toBe(now);
    expect(readLogoKey((await getSettings()).logo)?.hash).toBe(now);
  });
});
