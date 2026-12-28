/**
 * 저장 뒤 답을 못 받은 페이먼트 표(lib/rowKeep.ts)가 보낸 표(app_submit_token)로 결과를 묻는다. 끝나지 않은 저장은 취소로 적으므로(action.closeToken) POST 다.
 * 로그인한 사람만, 저장이 끝났는지만 답한다
 */
import { closeToken } from "@/lib/action";
import { currentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const headers = { "Cache-Control": "no-store" };
  if (!(await currentUser())) return Response.json({}, { status: 401, headers });
  return Response.json({ saved: await closeToken((await req.text()).slice(0, 100)) }, { headers });
}
