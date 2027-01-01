import { ProjectApprove } from "./ProjectApprove";
import { SavedOnly } from "./SavedOnly";
import type { Project } from "@/lib/repo/projects";
import type { RequestInfo } from "@/lib/repo/returned";
import type { Settings } from "@/lib/settingsRules";

/** 반려된 프로젝트: 무엇을 고쳐야 하는지 고치는 화면 위에 한 줄로 */
export function ReturnedNote({ r }: { r: RequestInfo }) {
  return r.returned && <div className="flash warn noprint" role="note">{r.returned.what} · {r.returned.who}{r.returned.why && <> · 사유: {r.returned.why}</>}</div>;
}

/** 고친 뒤 이 화면에서 바로 승인요청. 저장하지 않은 항목이 있는 동안은 누르지 못한다: 저장하지 않은 금액으로 승인을 요청하지 않게 */
export function RequestBar({ r, p, back, st }: { r: RequestInfo; p: Project; back: string; st: Pick<Settings, "projectRejectReasons" | "poReasons"> }) {
  if (!r.ask) return null;
  const ask = { p: { pro_num: p.pro_num, project_name: p.project_name, po_number: p.po_number, round: r.ask.round }, a: "manager" as const, seen: r.ask.seen, back, reasons: st.projectRejectReasons, poReasons: st.poReasons, sums: r.ask.sums, proxy: r.ask.proxy };
  return (
    <div className="btnbar request-bar noprint">
      <b>프로젝트 승인요청</b>
      <SavedOnly off={<ProjectApprove {...ask} off />}><ProjectApprove {...ask} off={r.ask.off} /></SavedOnly>
    </div>
  );
}
