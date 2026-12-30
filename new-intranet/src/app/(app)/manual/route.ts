/** 사용설명서(불편-57). 어느 판을 보이는지는 lib/manuals 한 곳에 있다 */
import { manualLogin, manualPdf } from "@/lib/manualFile";
import { mainManual } from "@/lib/manuals";
import { currentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET() {
  const me = await currentUser();
  return me ? manualPdf(mainManual(me)) : manualLogin("/manual");
}
