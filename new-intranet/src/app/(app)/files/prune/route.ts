/** 보관 기간이 지난 증빙 치우기. 화면이 열릴 때 뒤에서 부른다(components/FilePrune). 언제·무엇을 치우는지는 repo/paymentFiles */
import { requireUser } from "@/lib/session";
import { plain } from "@/lib/fileHttp";
import { FILE_HEADER } from "@/lib/fileKinds";
import { pruneSoon } from "@/lib/repo/paymentFiles";

export const dynamic = "force-dynamic";

/** 직원의 저장이 아니라 저장 감싸개(change)를 쓰지 않는다. 저장 관문은 치울 때만 pruneFiles 가 스스로 지난다 */
export async function POST(req: Request) {
  await requireUser();
  if (req.headers.get(FILE_HEADER) !== "1") return plain("", 400);
  await pruneSoon();
  return new Response(null, { status: 204 });
}
