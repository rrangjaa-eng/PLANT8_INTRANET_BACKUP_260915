import { ListCols } from "@/components/ListCols";
import { cases } from "@/lib/money";
import { DateInput } from "@/components/DateInput";
import Link from "next/link";
import { requireAdminTeam } from "@/lib/session";
import { idOf, sp } from "@/lib/form";
import { showStamp, toIso } from "@/lib/dates";
import { AUDIT_SORT, auditActors, auditProjectName, KEEP, listAudit, type AuditFilter } from "@/lib/audit";
import { SortHead, SortTh, type SortCtx } from "@/components/SortTh";
import { parseSort } from "@/lib/sort";

import { actionLabel, ACTIONS, fieldLabel, isDerived, isTrialRecord, KIND_LABEL, parseDetail } from "@/lib/auditLabels";
import { getCutover } from "@/lib/cutover";
import { GoneOption } from "@/components/GoneOption";
import { Flash } from "@/components/Flash";
import { Pager } from "@/components/Pager";
import { extraText } from "@/lib/invoices";
import { managerLabel } from "@/lib/roles";
import { getSettings } from "@/lib/settings";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "변경 기록" };

const CHIP: Record<string, string> = { 삭제: "bad", 반려: "bad", "로그인 실패": "bad", "로그인 잠김": "bad", "기록 실패": "bad", 추가: "ok", 승인: "ok" };
/** 저장된 값을 화면의 말로: 직원의 결재 역할은 「기획2팀」이 아니라 「기획2팀 팀장」 */
const shown = (kind: string, key: string, v: string) => (kind === "member" && key === "neo_manager" && v ? managerLabel(v) : kind === "project" && key === "invoice_extra" ? extraText(v) : v);
const blank = (v: string) => (v === "" ? <span className="muted">(미입력)</span> : v);

export default async function AuditPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdminTeam();
  const q = sp(await searchParams);
  const PER = (await getSettings()).perAudit;
  const kind = q.kind && q.kind in KIND_LABEL ? q.kind : "";
  const f: AuditFilter = {
    kind,
    // 종류가 「전체」면 로그인·열람 기록은 뺀다(작업을 골랐으면 그 작업만 보므로 빼지 않는다)
    routineOff: !kind && q.kind !== "all" && !q.action,
    action: (q.action ?? "").slice(0, 20),
    actor: (q.actor ?? "").slice(0, 45),
    q: (q.q ?? "").trim().slice(0, 100),
    from: toIso(q.from),
    to: toIso(q.to),
    pro: idOf(q.pro) || undefined,
  };
  // 기간을 거꾸로 넣어도 찾는다 (다른 목록과 같게)
  if (f.from && f.to && f.from > f.to) [f.from, f.to] = [f.to, f.from];
  const page = Math.max(1, idOf(q.page) || 1);
  const sort = parseSort(q, AUDIT_SORT);
  // 종류는 화면에 보이는 이름의 가나다순으로
  const kindOrder = Object.entries(KIND_LABEL).sort((a, b) => a[1].localeCompare(b[1], "ko")).map(([k]) => k);
  const [{ list, total }, actors, proName, cut] = await Promise.all([listAudit(f, (page - 1) * PER, PER, sort, kindOrder), auditActors(), f.pro ? auditProjectName(f.pro) : null, getCutover()]);
  const params = { kind: q.kind ?? "", action: f.action ?? "", actor: f.actor ?? "", q: f.q ?? "", from: f.from ?? "", to: f.to ?? "", pro: f.pro ? String(f.pro) : "" };
  const sc: SortCtx = { base: "/settings/audit", params, sort };
  const pagerParams = { ...params, sort: sort?.key ?? "", dir: sort?.dir ?? "" };
  const filtered = Object.values(params).some(Boolean);
  return (
    <>
      <div className="head">
        <h1>변경 기록</h1>
        <Link className="btn" href="/settings">시스템 설정으로</Link>
      </div>
      <Flash q={q} />
      <p className="muted">
        보관 기간: {KEEP.otherYears}년 (페이먼트 {KEEP.paymentYears}년, 열람 {KEEP.viewYears}년)<br />
        예전 인트라넷에서 바꾼 것은 업체 등록·업체명·계좌만 기록됩니다(가져오면서 삭제한 이월·지급일 사유 포함).
      </p>
      <form method="get" className="panel filters">
        <label>종류
          <select name="kind" defaultValue={q.kind === "all" ? "all" : kind}>
            <option value="">전체 (로그인·열람 제외)</option>
            {Object.entries(KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            <option value="all">전체 (로그인·열람 포함)</option>
          </select>
        </label>
        <label>작업
          <select name="action" defaultValue={f.action}>
            <option value="">전체</option>
            {ACTIONS.map((a) => <option key={a} value={a}>{actionLabel(a)}</option>)}
          </select>
        </label>
        <label>작업자
          <select name="actor" defaultValue={f.actor}>
            <option value="">전체</option>
            <GoneOption value={f.actor ?? ""} list={actors.map((a) => a.actor_id)} name={f.actor ?? ""} saved />
            {actors.map((a) => <option key={a.actor_id} value={a.actor_id}>{a.actor_name ? `${a.actor_name} (${a.actor_id})` : a.actor_id}</option>)}
          </select>
        </label>
        <label>기간 시작<DateInput name="from" defaultValue={f.from} /></label>
        <label>기간 끝<DateInput name="to" defaultValue={f.to} /></label>
        <label>검색어<input name="q" defaultValue={f.q} maxLength={100} placeholder="행사명·업체·바뀐 값" /></label>
        {f.pro ? <input type="hidden" name="pro" value={f.pro} /> : null}
        {sort && <><input type="hidden" name="sort" value={sort.key} /><input type="hidden" name="dir" value={sort.dir} /></>}
        <button className="btn primary" type="submit">검색</button>
        {filtered && <Link className="btn" href="/settings/audit">초기화</Link>}
      </form>
      {f.pro ? <p className="muted">{proName?.trim() ? `「${proName.trim()}」` : "삭제된 프로젝트"}에 딸린 기록만 표시 중입니다.</p> : null}
      <p className="muted">모두 {cases(total)}</p>
      <div className="tbl-wrap">
        <table className="cols-audit">
          <ListCols of="audit" />
          <SortHead ctx={sc}><tr><SortTh k="at" ctx={sc}>일시</SortTh><SortTh k="actor" ctx={sc} className="l">작업자</SortTh><SortTh k="kind" ctx={sc}>종류</SortTh><SortTh k="action" ctx={sc}>작업</SortTh><th>대상</th><th className="l">내용</th></tr></SortHead>
          <tbody>
            {list.map((r) => {
              const d = parseDetail(r.detail);
              const changes = Object.entries(d.changes ?? {}).filter(([k]) => !isDerived(r.kind, k));
              const values = Object.entries(d.values ?? {}).filter(([k]) => !isDerived(r.kind, k));
              const pn = (r.project_name ?? "").trim();
              const trial = isTrialRecord(r.created_at, cut);
              return (
                <tr key={r.id} className="vtop">
                  <td className="nowrap">{showStamp(r.created_at)}</td>
                  <td className="nowrap name-cell l k">{r.actor_name || r.actor_id}{r.actor_name ? <small className="muted"> ({r.actor_id})</small> : null}</td>
                  <td className="nowrap">{KIND_LABEL[r.kind as keyof typeof KIND_LABEL] ?? r.kind}</td>
                  <td className="nowrap"><span className={`chip ${CHIP[r.action] ?? ""}`}>{actionLabel(r.action)}</span></td>
                  <td>
                    {/* 프로젝트 기록은 제목이 곧 프로젝트 이름이라 제목을 눌러 모아 보게 하고, 나머지는 딸린 프로젝트 이름을 옆에 보인다 */}
                    {/* 전환 전 기록은 번호가 같은 지금 프로젝트에 잇지 않는다(시험 자료라 다른 프로젝트일 수 있다) */}
                    {trial ? <>{r.title} <small className="muted">(전환 전 시험 기간)</small></>
                      : r.pro_num && r.kind === "project" && pn && pn === r.title.trim()
                      ? <Link href={`/settings/audit?pro=${r.pro_num}`} title="이 프로젝트에 딸린 기록만 보기">{r.title}</Link>
                      : <>
                          {r.title}
                          {r.pro_num ? <> <Link href={`/settings/audit?pro=${r.pro_num}`} title="이 프로젝트에 딸린 기록만 보기"><small>{pn || "삭제된 프로젝트"}</small></Link></> : null}
                        </>}
                  </td>
                  <td className="minw260 l">
                    {changes.map(([k, [a, b]]) => (
                      <div key={k}><b>{fieldLabel(r.kind, k)}</b>: {blank(shown(r.kind, k, a))} → {blank(shown(r.kind, k, b))}</div>
                    ))}
                    {d.note && <div>{d.note}</div>}
                    {values.length > 0 && (
                      <details>
                        <summary>{r.action === "삭제" ? "삭제한 내용" : "내용"} {values.length}칸 보기</summary>
                        {values.map(([k, v]) => <div key={k}><b>{fieldLabel(r.kind, k)}</b>: {blank(shown(r.kind, k, v))}</div>)}
                      </details>
                    )}
                  </td>
                </tr>
              );
            })}
            {!list.length && <tr><td colSpan={6} className="c muted">{filtered ? "조건에 맞는 기록이 없습니다." : "아직 남은 기록이 없습니다."}</td></tr>}
          </tbody>
        </table>
      </div>
      <Pager base="/settings/audit" page={page} total={total} per={PER} params={pagerParams} />
    </>
  );
}
