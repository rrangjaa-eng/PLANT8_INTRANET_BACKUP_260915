/** 모든 화면의 안내(저장 막힘·시험 기간·공지·예전 인트라넷 자료 시각). 열어 둔 화면(components/SiteNotes)이 다시 묻는다. 자료가 통째로 바뀌기 전에 연 화면이면 저장이 막힌 까닭으로 그것을 알린다(lib/dataEpoch). 로그인한 사람만 */
import { fromOldData, OLD_DATA } from "@/lib/dataEpoch";
import { siteNotes } from "@/lib/siteNotes";
import { currentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET() {
  const headers = { "Cache-Control": "no-store" };
  if (!(await currentUser())) return Response.json({}, { status: 401, headers });
  const [notes, old] = await Promise.all([siteNotes(), fromOldData()]);
  return Response.json({ ...notes, blocked: notes.blocked ?? (old ? OLD_DATA : null) }, { headers });
}
