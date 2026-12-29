import { invoiceItems } from "@/lib/invoices";
import { showDate } from "@/lib/dates";
import { won } from "@/lib/money";
import { advanceOf, baseYearOf } from "@/lib/carryRules";
import { getCarry } from "@/lib/repo/carry";
import { type Project } from "@/lib/repo/projects";

/** 이월된 프로젝트를 열었을 때 맨 위에 붙는 안내 한 줄. 이월되지 않았으면 아무것도 그리지 않는다. */
export async function CarryNote({ p }: { p: Project }) {
  const c = await getCarry(p.pro_num);
  if (!c?.to_year) return null;
  const advance = advanceOf(invoiceItems(p), c.to_year, baseYearOf(p.project_edate, p.project_name));
  return (
    <div className="flash carry-note" role="note">
      <b>이월</b> · 이 프로젝트는 {c.to_year}년 프로젝트 목록에 표시됩니다.
      {advance > 0 ? <> {c.to_year - 1}년까지 발행한 계산서 {won(advance)}원은 선수금입니다.</> : null}
      {c.updated_at ? <span className="muted"> (관리팀 확정 {showDate(c.updated_at)})</span> : null}
    </div>
  );
}
