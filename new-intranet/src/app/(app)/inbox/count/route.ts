import { requireUser } from "@/lib/session";
import { awaitingCount } from "@/lib/repo/awaiting";

/** 메뉴의 결재 대기 건수. 화면이 바뀔 때마다 components/Awaiting.tsx 가 묻는다 */
export async function GET() {
  const me = await requireUser();
  return Response.json({ n: await awaitingCount(me) }, { headers: { "Cache-Control": "no-store" } });
}
