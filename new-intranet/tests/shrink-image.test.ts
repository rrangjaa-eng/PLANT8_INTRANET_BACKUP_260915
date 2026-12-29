/** 사진 줄이기: 여러 장이 든 파일을 말없이 첫 장만 남기지 않는가 (브라우저의 그리기는 흉내 낸다) */
import { afterEach, describe, expect, it, vi } from "vitest";
import { shrinkImage } from "@/lib/fileClient";
import { manyFrames, MAX_FILE_BYTES } from "@/lib/fileKinds";

const txt = (s: string) => [...s].map((c) => c.charCodeAt(0));
const chunk = (name: string, n: number) => [0, 0, 0, n, ...txt(name), ...Array(n + 4).fill(0)];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...chunk("IHDR", 13)];
const webp = (flag: number) => [...txt("RIFF"), 0, 0, 0, 0, ...txt("WEBPVP8X"), 10, 0, 0, 0, flag, 0, 0, 0];
const heic = (brand: string) => [0, 0, 0, 24, ...txt(`ftyp${brand}`)];
const SAMPLES: [string, string, number[], boolean][] = [
  ["PNG", "image/png", [...PNG, ...chunk("IDAT", 4)], true],
  ["움직이는 PNG", "image/png", [...PNG, ...chunk("gAMA", 4), ...chunk("acTL", 8), ...chunk("IDAT", 4)], false],
  ["WebP", "image/webp", webp(0x10), true],
  ["움직이는 WebP", "image/webp", webp(0x12), false],
  ["JPG", "image/jpeg", [0xff, 0xd8, 0xff, 0xe0], true],
  ["아이폰 원본", "image/heic", heic("heic"), true],
  ["아이폰 연속 사진", "image/heic", heic("hevc"), false],
  ["GIF", "image/gif", txt("GIF89a"), false],
  ["여러 장 스캔 TIFF", "image/tiff", [0x49, 0x49, 0x2a, 0], false],
];

afterEach(() => vi.unstubAllGlobals());
/** 투명도가 alpha 인 사진을 그리는 브라우저 흉내 */
const page = (alpha: number, out: (type: string) => Blob) => vi.stubGlobal("document", { createElement: () => ({
  getContext: () => ({ drawImage() {}, getImageData: () => ({ data: new Uint8ClampedArray([0, 0, 0, 255, 0, 0, 0, alpha]) }) }),
  toBlob: (ok: (b: Blob) => void, type: string) => ok(out(type)),
}) });
describe("사진 줄이기", () => {
  it("투명한 곳이 있는 그림(흰 글자만 있는 도장 등)은 흰 바탕을 깔지 않고 원본을 둔다. 한도를 넘을 때만 투명을 지키는 PNG 로 줄인다", async () => {
    vi.stubGlobal("createImageBitmap", async () => ({ width: 4000, height: 3000, close() {} }));
    page(0, (type) => new Blob(["x"], { type }));
    const png = (n: number) => new File([new Uint8Array(SAMPLES[0][2]), new Uint8Array(n)], "a.png", { type: "image/png" });
    const mid = png(800 * 1024);
    expect(await shrinkImage(mid)).toBe(mid);
    expect((await shrinkImage(png(MAX_FILE_BYTES))).type).toBe("image/png");
    // 투명을 담을 수 없는 JPG 는 살피지 않는다
    expect((await shrinkImage(new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), new Uint8Array(800 * 1024)], "a.jpg", { type: "image/jpeg" }))).type).toBe("image/jpeg");
  });
  it.each(SAMPLES)("%s", async (_, type, head, shrinks) => {
    const small = new Blob(["x"], { type: "image/jpeg" });
    vi.stubGlobal("createImageBitmap", async () => ({ width: 4000, height: 3000, close() {} }));
    page(255, () => small);
    const file = new File([new Uint8Array(head), new Uint8Array(800 * 1024)], "a", { type });
    expect(await shrinkImage(file)).toBe(shrinks ? small : file);
  });
  it("앞부분만으로 가리지 못한 PNG 는 여러 장으로 본다", () => {
    expect([manyFrames(new Uint8Array(PNG)), manyFrames(new Uint8Array([0x89])), manyFrames(new Uint8Array())]).toEqual([true, false, false]);
  });
});
