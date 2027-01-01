import { readLogo } from "@/lib/repo/logo";
import { lightLogo } from "@/lib/repo/logoLight";
import { BASIC_LIGHT, BASIC_LOGO } from "@/lib/siteLogo";

/**
 * 업로드한 회사 로고. 로그인 화면에도 보여야 해 로그인 없이 연다: 지금 쓰는 로고 하나만 내주고, 다른 자료는 읽지 않는다(tests/page-guard.test.ts OPEN).
 * 주소의 번호(v)가 지금 로고와 같을 때만 오래 보관하게 한다. 로고를 바꾸기 전에 연 화면은 지금 로고를 받되 보관하지 않는다.
 * on=dark 는 진한 메뉴 위에 놓을 밝은 로고다.
 */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams, dark = q.get("on") === "dark";
  const x = await readLogo();
  if (!x) return new Response(null, { status: 307, headers: { Location: dark ? BASIC_LIGHT : BASIC_LOGO, "Cache-Control": "no-store" } });
  const now = q.get("v") === x.hash;
  const out = dark ? await lightLogo(x) : x;
  return new Response(new Uint8Array(out.img), { headers: { "Content-Type": out.mime, "Cache-Control": now ? "public, max-age=31536000, immutable" : "no-store" } });
}
