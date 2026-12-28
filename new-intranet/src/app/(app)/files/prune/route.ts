/** 보관 기간이 지난 증빙 치우기. 화면이 열릴 때 뒤에서 부른다(components/FilePrune). 언제·무엇을 치우는지는 repo/paymentFiles */
import { requireUser } from "@/lib/session";
import { change } from "@/lib/fileHttp";
import { pruneSoon } from "@/lib/repo/paymentFiles";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  await requireUser();
  return change(req, async () => {
    await pruneSoon();
    return { ok: true, msg: "" };
  });
}
