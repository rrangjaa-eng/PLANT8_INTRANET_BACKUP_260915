/** 이 한 번용 표들(폼의 Once, 새 항목마다의 표) 가운데 저장이 끝난 것은 무엇인가(app_submit_token). 저장 뒤 답을 못 받은 화면(lib/rowKeep.ts)이 묻는다. 로그인한 사람만, 저장이 끝난 표만 돌려준다 */
import { onceSaved } from "@/lib/action";
import { currentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const headers = { "Cache-Control": "no-store" };
  if (!(await currentUser())) return Response.json({}, { status: 401, headers });
  return Response.json({ saved: await onceSaved(new URL(req.url).searchParams.getAll("token")) }, { headers });
}
