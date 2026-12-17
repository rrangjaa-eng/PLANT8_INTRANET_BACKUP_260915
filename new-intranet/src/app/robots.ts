import type { MetadataRoute } from "next";

/** /robots.txt: 모든 검색 로봇에게 모든 주소를 막는다(다른 분야 S-06). 화면마다 붙는 검색 제외 머리글은 next.config.ts */
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: "*", disallow: "/" } };
}
