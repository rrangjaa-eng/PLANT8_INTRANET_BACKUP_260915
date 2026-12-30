/** 「신규기능_리저브현황」. 메뉴에 보이지 않는 사람(관리팀, 리저브 메뉴가 닫힌 때)이 주소로 열면 자기 사용설명서로 보낸다 */
import { manualAway, manualLogin, manualPdf } from "@/lib/manualFile";
import { reserveManual } from "@/lib/manuals";
import { currentUser } from "@/lib/session";
import { getSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

export async function GET() {
  const me = await currentUser();
  if (!me) return manualLogin("/manual/reserve");
  const m = reserveManual(me, (await getSettings()).reserveOn);
  return m ? manualPdf(m) : manualAway("/manual");
}
