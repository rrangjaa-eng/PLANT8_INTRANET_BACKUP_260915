import { requireUser } from "@/lib/session";
import { inboxCount, leaveTodo } from "@/lib/repo/todo";

/**
 * 메뉴의 숫자. 화면이 바뀔 때마다 components/Awaiting.tsx 가 묻는다.
 * n: 결재할 것의 수(지금 메뉴가 그리는 것) · inbox: 「결재·일정」 숫자와 그 뜻 · leave: 「연차」 숫자
 */
export async function GET() {
  const me = await requireUser();
  const [inbox, leave] = await Promise.all([inboxCount(me), leaveTodo(me)]);
  return Response.json({ n: inbox.what === "결재 대기" ? inbox.n : 0, inbox, leave: leave.n }, { headers: { "Cache-Control": "no-store" } });
}
