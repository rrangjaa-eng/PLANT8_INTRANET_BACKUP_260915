/** 전환을 기다리는 화면(CutoverWatch)이 묻는 지금 상태 */
import { requireAdminTeam } from "@/lib/session";
import { cutoverWatchNow } from "@/lib/cutover";

export const dynamic = "force-dynamic";

export async function GET() {
  await requireAdminTeam();
  return Response.json(await cutoverWatchNow(), { headers: { "Cache-Control": "no-store" } });
}
