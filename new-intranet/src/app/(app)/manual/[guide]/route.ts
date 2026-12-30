/** 「신규기능」 안내 문서. 메뉴에 보이는 문서만 연다. 메뉴에 없는 것(관리팀, 리저브 메뉴가 닫힌 때, 없는 이름)을 주소로 열면 자기 사용설명서로 보낸다 */
import { manualAway, manualLogin, manualPdf } from "@/lib/manualFile";
import { manualsFor } from "@/lib/manuals";
import { currentUser } from "@/lib/session";
import { getSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

export async function GET(_: Request, { params }: { params: Promise<{ guide: string }> }) {
  const href = `/manual/${encodeURIComponent((await params).guide)}`;
  const me = await currentUser();
  if (!me) return manualLogin(href);
  const m = manualsFor(me, (await getSettings()).reserveOn).find((x) => x.href === href);
  return m ? manualPdf(m) : manualAway("/manual");
}
