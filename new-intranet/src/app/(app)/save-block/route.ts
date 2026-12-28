/** 지금 저장이 막혀 있나(전환 예약·진행·멈춤, DB 되살리기). 자료가 통째로 바뀌기 전에 연 화면이면 그것도 알린다. 열어 둔 화면의 안내 띠(components/SaveBlock)가 묻는다. 로그인한 사람만 */
import { savesBlocked } from "@/lib/cutover";
import { fromOldData, OLD_DATA } from "@/lib/dataEpoch";
import { currentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET() {
  const headers = { "Cache-Control": "no-store" };
  if (!(await currentUser())) return Response.json({}, { status: 401, headers });
  return Response.json({ blocked: (await savesBlocked()) ?? ((await fromOldData()) ? OLD_DATA : null) }, { headers });
}
