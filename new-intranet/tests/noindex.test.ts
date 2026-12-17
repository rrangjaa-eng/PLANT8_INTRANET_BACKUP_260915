/**
 * 검색 엔진 막기(다른 분야 S-06, 사용자 결정 12-17 「검색엔진만 막기」). 밖에서 열리는 길은 웹 화면과 예전 서버 업로드 통로 둘이다.
 * 둘 다 같은 값(src/lib/noindex.ts)을 모든 응답에 붙이고, /robots.txt 는 전부 막는다.
 */
import http from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import nextConfig from "../next.config";
import robots from "../src/app/robots";
import { NOINDEX } from "../src/lib/noindex";
import { handler } from "../scripts/sync-upload";

describe("검색 엔진 막기", () => {
  it("값은 색인·따라가기·보관·미리보기를 모두 막는다", () => {
    for (const w of ["noindex", "nofollow", "noarchive", "nosnippet"]) expect(NOINDEX).toContain(w);
  });
  it("웹의 모든 주소에 X-Robots-Tag 머리글이 붙는다", async () => {
    const rules = await nextConfig.headers!();
    const all = rules.filter((r) => r.source === "/:path*");
    expect(all).toHaveLength(1);
    expect(all[0].headers).toContainEqual({ key: "X-Robots-Tag", value: NOINDEX });
  });
  it("/robots.txt 는 모든 로봇에게 모든 주소를 막는다", () => {
    expect(robots().rules).toEqual({ userAgent: "*", disallow: "/" });
  });
  it("업로드 통로도 모든 응답(거절 포함)에 머리글을 붙인다", async () => {
    const srv = http.createServer(handler("bucket", "x".repeat(40))).listen(0);
    try {
      const port = (srv.address() as AddressInfo).port;
      const r = await fetch(`http://127.0.0.1:${port}/`);
      expect(r.status).toBe(404);
      expect(r.headers.get("x-robots-tag")).toBe(NOINDEX);
    } finally {
      srv.close();
    }
  });
});
