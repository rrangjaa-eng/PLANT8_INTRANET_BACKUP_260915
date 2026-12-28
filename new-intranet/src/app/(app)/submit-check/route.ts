/** 이 한 번용 표(Once)로 보낸 저장이 끝났나(app_submit_token). 저장 뒤 화면을 못 그린 오류 화면(app/error.tsx)이 묻는다. 로그인한 사람만, 있다·없다만 답한다 */
import { onceSaved } from "@/lib/action";
import { currentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const headers = { "Cache-Control": "no-store" };
  if (!(await currentUser())) return Response.json({}, { status: 401, headers });
  return Response.json({ saved: await onceSaved(new URL(req.url).searchParams.get("token") ?? "") }, { headers });
}
