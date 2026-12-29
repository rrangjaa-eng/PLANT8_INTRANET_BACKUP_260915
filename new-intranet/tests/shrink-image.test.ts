/** 사진 줄이기: 여러 장이 든 파일을 말없이 첫 장만 남기지 않는가 (브라우저의 그리기는 흉내 낸다) */
import { afterEach, describe, expect, it, vi } from "vitest";
import { shrinkImage } from "@/lib/fileClient";
import { manyFrames } from "@/lib/fileKinds";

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
describe("사진 줄이기", () => {
  it.each(SAMPLES)("%s", async (_, type, head, shrinks) => {
    const small = new Blob(["x"], { type: "image/jpeg" });
    vi.stubGlobal("createImageBitmap", async () => ({ width: 4000, height: 3000, close() {} }));
    vi.stubGlobal("document", { createElement: () => ({ getContext: () => ({ fillRect() {}, drawImage() {} }), toBlob: (ok: (b: Blob) => void) => ok(small) }) });
    const file = new File([new Uint8Array(head), new Uint8Array(800 * 1024)], "a", { type });
    expect(await shrinkImage(file)).toBe(shrinks ? small : file);
  });
  it("앞부분만으로 가리지 못한 PNG 는 여러 장으로 본다", () => {
    expect([manyFrames(new Uint8Array(PNG)), manyFrames(new Uint8Array([0x89])), manyFrames(new Uint8Array())]).toEqual([true, false, false]);
  });
});
