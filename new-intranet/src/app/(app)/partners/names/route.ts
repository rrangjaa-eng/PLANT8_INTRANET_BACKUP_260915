/** 업체명 칸의 고르기 목록(PartnerNames): 적은 글자가 든 업체명만 30곳까지. 이름만 내보낸다(계좌·연락처 없음) */
import { requireUser } from "@/lib/session";
import { NAMES_MAX } from "@/lib/rules";
import { isNamesFrom, NAMES_SHOWN } from "@/lib/namesFrom";
import { cardCompanies } from "@/lib/repo/cards";
import { paymentCompanies } from "@/lib/repo/payments";
import { projectCompanies } from "@/lib/repo/projects";
import { partnerNames, unknownPartners } from "@/lib/repo/masters";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const me = await requireUser();
  const p = new URL(req.url).searchParams, from = p.get("from");
  const q = (p.get("q") ?? "").slice(0, 100);
  if (from !== null && !isNamesFrom(from)) return Response.json([], { status: 400 });
  const find = { payments: paymentCompanies, projects: projectCompanies, cards: cardCompanies, partners: (_: unknown, w: string) => partnerNames(w, NAMES_SHOWN, true) };
  return Response.json(from ? await find[from](me, q) : await partnerNames(q), { headers: { "Cache-Control": "no-store" } });
}

/** 보낸 업체명 가운데 업체 등록에 없는 것만 돌려준다 (실행가 화면이 업체를 등록하고 돌아왔을 때 안내를 고친다). 이름 말고는 내보내지 않는다 */
export async function POST(req: Request) {
  await requireUser();
  const got: unknown = await req.json().catch(() => null);
  if (!Array.isArray(got)) return Response.json([], { status: 400 });
  const names = got.filter((n): n is string => typeof n === "string" && n.length <= 500).slice(0, NAMES_MAX);
  return Response.json(await unknownPartners(names), { headers: { "Cache-Control": "no-store" } });
}
