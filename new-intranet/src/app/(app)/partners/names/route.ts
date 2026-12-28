/** 업체명 칸의 고르기 목록(PartnerNames): 적은 글자가 든 업체명만 30곳까지. 이름만 내보낸다(계좌·연락처 없음) */
import { requireUser } from "@/lib/session";
import { partnerNames } from "@/lib/repo/masters";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  await requireUser();
  const q = (new URL(req.url).searchParams.get("q") ?? "").slice(0, 100);
  return Response.json(await partnerNames(q), { headers: { "Cache-Control": "no-store" } });
}
