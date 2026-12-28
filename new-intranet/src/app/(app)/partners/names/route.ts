/** 업체명 칸의 고르기 목록(PartnerNames): 적은 글자가 든 업체명만 30곳까지. 이름만 내보낸다(계좌·연락처 없음) */
import { requireUser } from "@/lib/session";
import { NAMES_MAX } from "@/lib/rules";
import { partnerNames, unknownPartners } from "@/lib/repo/masters";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  await requireUser();
  const q = (new URL(req.url).searchParams.get("q") ?? "").slice(0, 100);
  return Response.json(await partnerNames(q), { headers: { "Cache-Control": "no-store" } });
}

/** 보낸 업체명 가운데 업체 등록에 없는 것만 돌려준다 (실행가 화면이 업체를 등록하고 돌아왔을 때 안내를 고친다). 이름 말고는 내보내지 않는다 */
export async function POST(req: Request) {
  await requireUser();
  const got: unknown = await req.json().catch(() => null);
  if (!Array.isArray(got)) return Response.json([], { status: 400 });
  const names = got.filter((n): n is string => typeof n === "string" && n.length <= 500).slice(0, NAMES_MAX);
  return Response.json(await unknownPartners(names), { headers: { "Cache-Control": "no-store" } });
}
