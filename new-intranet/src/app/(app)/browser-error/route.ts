/** 직원의 브라우저에서 깨진 화면을 기록에 한 줄 남긴다(lib/browserError). 로그인한 사람만 */
import { takeBrowserError } from "@/lib/browserError";
import { currentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (!(await currentUser())) return Response.json({}, { status: 401, headers: { "Cache-Control": "no-store" } });
  return takeBrowserError(req, await currentUser());
}
