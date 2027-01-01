import Link from "next/link";
import { cases, count } from "@/lib/money";
import { requireAdminTeam } from "@/lib/session";
import { sp } from "@/lib/form";
import { showStamp } from "@/lib/dates";
import { RENUMBER_FROM_YY } from "@/lib/projectCode";
import { AFTER_CUTOVER_DAYS, CUTOVER_KEEP, CUTOVER_QUIET_MIN, cutoverRef, cutoverSeen, cutoverWipeCounts, daysSinceCutover, getCutover, getSyncState, oldInputWatch, recentSyncLog, loggedProjects, showsFail, syncHealth, syncPaceOf } from "@/lib/cutover";
import { BASE_LOST_DO } from "@/lib/siteNotesText";
import { dumpWhen, sourceSilent } from "@/lib/syncDump";
import { legacyLabel } from "@/lib/legacyTables";
import { josa } from "@/lib/josa";
import type { CutoverReport, Totals } from "@/lib/afterCutover";
import { Flash } from "@/components/Flash";
import { ConfirmButton } from "@/components/Confirm";
import { ackOldInputAction, cancelCutoverAction, requestCutoverAction } from "./actions";
import { ActionForm } from "@/components/ActionForm";
import { CutoverWatch } from "@/components/CutoverWatch";
import { Download } from "@/components/Download";
import { CUTOVER_DONE, watchOf } from "@/lib/cutoverWatch";
import { cutoverTodo } from "@/lib/cutoverTodo";
import { FieldName } from "@/components/FieldName";
import { recentEditors } from "@/lib/audit";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "자료 가져오기·전환" };

export const dynamic = "force-dynamic";

const n = count;
/** 대조표 한 칸: 건수와 금액 합계 */
const TotalsCell = ({ t }: { t: Totals | null }) =>
  t ? <>{n(t.n)}건{t.sums.map((s) => <div key={s.label}><small className="muted">{s.label} {n(s.v)}</small></div>)}</> : <span className="muted">-</span>;
/** 저장된 대조표(JSON)를 읽는다. 못 읽으면 null(화면은 「대조표 없음」으로) */
function readReport(raw: string | null): CutoverReport | null {
  try {
    return raw ? (JSON.parse(raw) as CutoverReport) : null;
  } catch {
    return null;
  }
}

export default async function SyncPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdminTeam();
  const q = sp(await searchParams);
  const [cut, log, health, state] = await Promise.all([getCutover(), recentSyncLog(200), syncHealth(), getSyncState()]);
  // 전환·자동 실행을 말하는 글은 모두 여기서 받는다. 한 달 뒤 정리를 마치면 자동 실행이 없는 것이 정상이다
  const pace = syncPaceOf(cut, state, health);
  // 전환 뒤 예전 인트라넷 비교가 어떤지는 한 달 뒤 정리와 같은 함수로 본다
  const watch = oldInputWatch(state, health);
  const runs = log.filter((r) => r.kind === "실행").slice(0, 10);
  const notes = log.filter((r) => r.kind !== "실행").slice(0, 100);
  const linked = await loggedProjects(notes, cut);
  const pending = cut?.status === "requested" || cut?.status === "running";
  const done = cut?.status === "done";
  const failing = showsFail(cut, health);
  const wipes = done || pending ? [] : await cutoverWipeCounts();
  // 예약하는 순간 모두의 저장이 막힌다: 방금까지 저장하던 사람이 있으면 예약 전에 보여 준다(근무 시간 중 예약으로 여러 사람이 막히지 않게)
  const editors = done || pending ? [] : await recentEditors(CUTOVER_QUIET_MIN);
  // 전환은 이 화면에 보인 자료 그대로 한다. 보통은 반영된 자료(새 자료가 반영 전이면 예약을 받지 않음),
  // 멈춤에서 다시 예약할 때는 버킷의 가장 새 자료다(cutoverRef 한 곳에서 정한다)
  const shown = state?.imported_ref ?? null;
  const broken = cut?.status === "broken", lost = pace.phase === "lost";
  // 바꾸기 전에 그만두면 어느 상태로 끝나는가(cutover.finishCutover)
  const ends = broken || cut?.from_broken ? "멈춤" : "실패";
  const target = cutoverRef(pace.phase, state);
  const pick = "ref" in target ? target.ref : null;
  // 예전 서버가 평일 하루 넘게 자료를 보내지 않음. 전환 뒤에는 오지 않는 것이 정상이라 보지 않는다
  const silent = done ? null : sourceSilent(state?.pending_ref ?? state?.imported_ref);
  const days = daysSinceCutover(cut);
  // 전환한 뒤에는 그날 할 것(직원 메일·인트라넷 주소)만 정리하는 날까지 둔다
  const todo = !done ? await cutoverTodo() : (days ?? 0) <= AFTER_CUTOVER_DAYS ? (await cutoverTodo()).filter((t) => t.by === "전환한 날") : [];
  // 전환을 기다리는 동안만 화면이 스스로 다시 묻는다
  const wait = watchOf(pace, cutoverSeen(cut));
  const report = done ? readReport(cut?.report ?? null) : null;
  return (
    <>
      <div className="head">
        <h1>자료 가져오기·전환</h1>
        <Link className="btn" href="/settings">시스템 설정으로</Link>
      </div>
      <Flash q={q} />
      {wait.wait && <CutoverWatch seen={wait.seen} />}
      {done && !cut?.closed_at && <p className="flash msg">{CUTOVER_DONE.text} <Link href={CUTOVER_DONE.link.href}>{CUTOVER_DONE.link.label}</Link></p>}

      <section className="panel">
        <h2>자동 가져오기</h2>
        <p className="muted">
          {done
            ? cut?.closed_at
              ? `전환 뒤 ${AFTER_CUTOVER_DAYS}일 정리를 마쳤습니다(${showStamp(cut.closed_at)}). 예전 인트라넷 자료는 더 받지 않습니다.`
              : `전환이 끝나 예전 인트라넷 자료는 더는 가져오지 않습니다. 전환 뒤 ${AFTER_CUTOVER_DAYS}일 동안은 자동 가져오기가 ${pace.every} 예전 인트라넷에 입력이 들어왔는지만 살핍니다(새 인트라넷 자료는 바꾸지 않습니다).`
            : pace.lead}
        </p>
        {pace.stopped && !cut?.closed_at && <p><span className="chip bad">돌지 않음</span> {pace.stopped}</p>}
        {silent && (
          <p>
            <span className="chip bad">멈춘 것 같음</span> {silent}
            <br /><small className="muted">평일(월~금) 하루 넘게 예전 인트라넷 자료가 오지 않으면 표시됩니다. 공휴일은 제외합니다. 임시공휴일·선거일에는 잘못 표시될 수 있습니다. 평일인데 표시되면 예전 인트라넷이 열리는지 보고, 열리는데도 표시되면 시스템 담당에게 문의해 주세요.</small>
          </p>
        )}
        {done && !cut?.closed_at && (
          <div className="old-input">
            {watch.compare === "failed" && health.failed && (
              <p>
                <span className="chip bad">비교 실패</span> {showStamp(health.failed.run_at)} <span className="prewrap">{health.failed.detail}</span>
                <br /><small className="muted">실패한 뒤로 예전 인트라넷에 들어온 입력은 아직 알 수 없습니다. {pace.retry} 계속되면 시스템 담당에게 이 글자를 그대로 전달해 주세요.</small>
              </p>
            )}
            {watch.compare === "pending" && (
              <p>
                <span className="chip warn">확인 중</span> {state?.pending_ref ? `예전 인트라넷에서 온 새 자료(${dumpWhen(state.pending_ref)})를 아직 비교하지 못했습니다.` : "전환 뒤 아직 한 번도 비교하지 않았습니다."} {pace.next} 뒤에 화면을 새로고침해 확인하세요.
              </p>
            )}
            {state?.old_input_ref ? (
              <>
                {watch.open
                  ? <span className="chip bad">예전 인트라넷 입력 있음</span>
                  : <span className="chip warn">확인함</span>} 전환 뒤 예전 인트라넷에 입력이 있었습니다({dumpWhen(state.old_input_ref)} 자료): <b>{state.old_input_note}</b>.
                이 내용은 새 인트라넷에 들어오지 않았습니다. <Link href="/settings/sync/after-cutover#old">무엇이 들어왔는지 보기</Link>
                <br /><small className="muted">입력한 직원에게 새 인트라넷에 다시 입력하게 하고, 예전 인트라넷은 사용하지 않도록 알려 주세요.</small>
                {watch.open && watch.compare !== "done" ? (
                  <><br /><small className="muted">비교를 마친 뒤에 「확인함」 단추가 표시됩니다. 지금 표시된 내용은 마지막으로 비교를 마친 자료의 것입니다.</small></>
                ) : watch.open ? (
                  <ActionForm action={ackOldInputAction}>
                    <input type="hidden" name="ref" value={state.old_input_ref} />
                    <button className="btn">확인함</button>{" "}
                    <small className="muted">다시 입력하게 했으면 누릅니다. 확인하지 않은 경고가 있으면 {AFTER_CUTOVER_DAYS}일 뒤 정리가 멈춥니다. 그 뒤 새 입력이 들어오면 경고가 다시 표시됩니다.</small>
                  </ActionForm>
                ) : (
                  <><br /><small className="muted">{state.old_input_ack_by}{josa(state.old_input_ack_by ?? "", "이가")} {state.old_input_ack_at ? showStamp(state.old_input_ack_at) : ""}에 확인함으로 표시했습니다.</small></>
                )}
              </>
            ) : watch.compare === "done" && (
              <><span className="chip yes">예전 인트라넷 입력 없음</span> 전환 뒤 예전 인트라넷에 들어온 입력이 없습니다.</>
            )}
            {health.checked && <> <span className="muted">(마지막으로 비교를 마친 때 {showStamp(health.checked.run_at)})</span></>}
            <br />
            <Link href="/settings/sync/after-cutover">전환 뒤 바뀐 것 보기·엑셀</Link>
            {days !== null && <small className="muted"> · 전환한 지 {days}일. {AFTER_CUTOVER_DAYS}일이 지나면 시스템 담당이 정리합니다(그때 전환 직후 사진과 예전 인트라넷 자료 사본을 삭제합니다).</small>}
          </div>
        )}
        {!done && (
          <p>
            반영된 예전 인트라넷 자료: <b>{shown ? dumpWhen(shown) : "아직 없음"}</b>
            {state?.pending_ref && <> · <span className="chip warn">반영 전</span> 새 자료 {dumpWhen(state.pending_ref)}</>}
            {state && <> <span className="muted">(마지막으로 살펴본 때 {showStamp(state.checked_at)})</span></>}
          </p>
        )}
        {!done && (health.checked || health.failed) && (
          <p>
            {health.checked && <>마지막으로 성공한 때: <b>{showStamp(health.checked.run_at)}</b> <span className="muted">({health.checked.detail})</span></>}
            {failing && health.failed && (
              <>
                {health.checked && <br />}
                <span className="chip bad">실패</span> {showStamp(health.failed.run_at)} <span className="prewrap">{health.failed.detail}</span>
                <br /><small className="muted">실패한 뒤로는 예전 인트라넷 자료가 넘어오지 않고 있습니다. {pace.retry} 계속되면 시스템 담당에게 이 글자를 그대로 전달해 주세요.</small>
              </>
            )}
          </p>
        )}
        {runs.length === 0 ? (
          <p className="muted">아직 가져온 기록이 없습니다.</p>
        ) : (
          <div className="tbl-wrap"><table>
            <thead><tr><th className="w130">언제</th><th>결과</th></tr></thead>
            <tbody>{runs.map((r) => <tr key={r.id}><td>{showStamp(r.run_at)}</td><td className="wrap">{r.detail}</td></tr>)}</tbody>
          </table></div>
        )}
      </section>

      <section className="panel">
        <h2>확인이 필요한 건</h2>
        <p className="muted">
          양쪽에서 수정했거나 따로 입력한 것으로 보이는 건입니다. 자동으로 합치지 않으니 직접 확인해 주세요.
        </p>
        {notes.length === 0 ? (
          <p className="muted">없습니다.</p>
        ) : (
          <div className="tbl-wrap"><table>
            <thead><tr><th className="w130">언제</th><th className="w80">구분</th><th className="w110">자료</th><th className="w90">번호</th><th className="l">내용</th></tr></thead>
            <tbody>
              {notes.map((r) => (
                <tr key={r.id}>
                  <td>{showStamp(r.run_at)}</td>
                  <td><span className={`chip ${["중복의심", "번호중복", "번호부여", "업체명다름"].includes(r.kind) ? "warn" : "bad"}`}>{r.kind}</span></td>
                  <td>{legacyLabel(r.tbl)}</td>
                  <td>{r.tbl === "fone_project" && linked.has(r.pk) ? <Link href={`/projects/${r.pk}/edit`}>{r.pk}</Link> : r.pk}</td>
                  <td className="wrap">{r.detail}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </section>

      {todo.length > 0 && (
        <section className="panel">
          <h2>{done ? "전환한 날 할 일" : "전환 전에 할 일"}</h2>
          <div className="tbl-wrap"><table>
            <thead><tr><th className="l">할 일</th><th>맡은 사람</th><th>끝낼 날</th><th>남은 건수</th></tr></thead>
            <tbody>
              {todo.map((t) => (
                <tr key={t.what}>
                  <td className="wrap">{t.what}</td>
                  <td>{t.who}</td>
                  <td>{t.by}</td>
                  <td>{t.left === null ? <span className="muted">직접 확인</span> : t.left ? <span className="chip warn">{cases(t.left)}</span> : <span className="chip yes">완료</span>}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </section>
      )}

      <section className="panel" id="cutover">
        <h2>전환 (넘어가는 날 한 번)</h2>
        {cut && (
          <p>
            상태: <b>{pace.status}</b>
            {cut.requested_at && <> · 예약 {showStamp(cut.requested_at)}{cut.requested_name ? ` (${cut.requested_name})` : ""}</>}
            {cut.started_at && <> · 시작 {showStamp(cut.started_at)}</>}
            {cut.finished_at && <> · 끝 {showStamp(cut.finished_at)}</>}
          </p>
        )}
        {lost ? <p className="chip bad prewrap">{BASE_LOST_DO}</p> : !pending && cut?.message && <p className={`${cut.status === "failed" || cut.status === "broken" ? "chip bad" : "muted"} prewrap`}>{cut.message}</p>}
        {done ? (
          <>
            <p>새 인트라넷은 이제 예전 인트라넷 자료와 cafe24 인트라넷 자료로 운영 중입니다. 다시 전환할 수 없습니다.</p>
            <h3>전환 대조표</h3>
            {report ? (
              <>
                <p className="muted">
                  전환에 사용한 예전 인트라넷 자료({dumpWhen(report.ref)})와 전환 직후({showStamp(report.at)}) 새 인트라넷의 건수·금액입니다.
                  「전환 뒤: 예전 자료」가 「예전 인트라넷」과 다르면 그 원인이 아래 설명에 있어야 합니다.
                  프로젝트·견적 항목·페이먼트·법인카드 사용은 cafe24 인트라넷 번호 기록으로, 나머지는 예전 자료에 같은 번호가 있는지로 가릅니다.
                </p>
                <div className="tbl-wrap"><table>
                  <thead><tr><th>자료</th><th>예전 인트라넷</th><th>전환 뒤: 예전 자료</th><th>전환 뒤: cafe24 자료</th><th>전환 뒤 합계</th></tr></thead>
                  <tbody>
                    {report.rows.map((r) => (
                      <tr key={r.table}>
                        <td>{r.label}</td>
                        <td><TotalsCell t={r.before} /></td>
                        <td><TotalsCell t={r.afterOld} /></td>
                        <td><TotalsCell t={r.cafe24} /></td>
                        <td><TotalsCell t={r.after} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table></div>
                {report.notes.length > 0 && <p className="muted">설명: {report.notes.join(" · ")}</p>}
              </>
            ) : (
              <p className="muted">대조표가 없습니다(이 기능이 생기기 전에 전환했습니다).</p>
            )}
          </>
        ) : pending ? (
          <ActionForm action={cancelCutoverAction}>
            <input type="hidden" name="seen" value={cutoverSeen(cut)} />
            <p className="muted">
              {pace.phase === "overrun" ? "그동안은 저장이 막혀 있습니다." : pace.phase === "running"
                ? "자료를 바꾸는 중입니다. 보통 20분 안에 끝납니다. 「완료」로 바뀌면 입력을 시작하세요. 그동안은 저장이 막혀 있습니다."
                : <><b>{cut?.dump_ref ? dumpWhen(cut.dump_ref) : "-"}</b> 예전 인트라넷 자료로 {pace.next} 때 바꿉니다. 그 사이 예전 인트라넷에 입력이 있어 새 자료가 올라오면 아무것도 바꾸지 않고 「{ends}」로 끝납니다. 시작되기 전에는 취소할 수 있습니다. 예약한 뒤로는 저장이 막혀 있습니다.</>}
            </p>
            {cut?.status === "requested" && <ConfirmButton className="btn" message="전환 예약을 취소할까요?">예약 취소</ConfirmButton>}
          </ActionForm>
        ) : lost ? null : (
          /* data-nokeep: 확인 글자는 지금 보이는 자료를 보고 적는 것이라 되돌아온 화면에 다시 채우지 않는다. 그사이 대상 자료가 바뀌었을 수 있다(5차 검토 30) */
          <ActionForm action={requestCutoverAction} data-nokeep>
            <p>
              <b>지금까지 새 인트라넷에서 시험 삼아 입력·수정한 업무 자료가 사라지고</b>, 예전 인트라넷의 마지막 자료와 cafe24 인트라넷(2025·2026) 자료로 바뀝니다. <b>시험 자료는 되돌릴 수 없습니다.</b>
            </p>
            <ol>
              <li>예전 인트라넷과 새 인트라넷 입력을 모두 멈추고 <b>{CUTOVER_QUIET_MIN}분 이상</b> 기다립니다.</li>
              <li>
                아래 <b>반영된 예전 인트라넷 자료</b> 시각이 예전 인트라넷에서 <b>마지막으로 입력한 시각보다 뒤</b>인지 확인합니다. 앞이면 {pace.next} 뒤에 새로고침해 다시 확인합니다.
                <br /><small className="muted">예) 마지막 입력 14:02 → 「2026.12.20 14:15」면 들어 있음, 「2026.12.20 13:45」면 아직 안 넘어옴</small>
              </li>
              <li>아래 표를 확인하고 「전환」을 입력해 예약합니다. 이 화면의 상태가 「완료」가 될 때까지 새 인트라넷은 저장을 받지 않습니다. 그 사이 예전 인트라넷에 새 자료가 올라오면 아무것도 바꾸지 않고 「{ends}」로 끝납니다.</li>
            </ol>
            <div className="tbl-wrap"><table>
              <thead><tr><th className="w150">전환하면</th><th className="l">무엇이</th></tr></thead>
              <tbody>
                <tr><td><span className="chip yes">그대로 남음</span></td><td className="wrap">{CUTOVER_KEEP}</td></tr>
                <tr><td><span className="chip warn">예전 인트라넷 것으로 바뀜</span></td><td className="wrap">프로젝트, 견적 항목, 페이먼트, 법인카드 사용, 직원, 업체(은행·계좌번호·예금주 포함), 클라이언트, 법인카드, 비용 분류. 새 인트라넷에서 새로 만든 것은 사라집니다. 새 인트라넷에서 삭제한 프로젝트도 예전 인트라넷이나 cafe24 인트라넷에 있던 것이면 모두 복구됩니다. 필요 없는 프로젝트는 전환 뒤에 다시 삭제하세요(행사일과 번호가 없는 것은 목록의 연도를 「전체」로 바꿔야 표시됩니다). {2000 + RENUMBER_FROM_YY}년 번호부터 겹치거나 누락된 프로젝트 번호에는 새 번호가 붙습니다.</td></tr>
                <tr>
                  <td><span className="chip bad">모두 삭제됨</span></td>
                  <td className="wrap">
                    {wipes.filter((w) => w.n > 0).map((w) => `${w.label} ${cases(w.n)}`).join(" · ") || "삭제할 자료 없음"}
                    <br /><Download className="btn small" href="/settings/sync/wipe/csv">엑셀로 받기</Download>
                    <br /><small className="muted">전환 뒤 다시 입력할 것을 받아 둡니다. 증빙 파일은 프로젝트의 「증빙 모두 받기」로 받습니다.</small>
                  </td>
                </tr>
              </tbody>
            </table></div>
            {broken ? (
              <p className="mt8">
                바꿀 예전 인트라넷 자료: <b>{pick ? dumpWhen(pick) : "-"}</b>
                <br /><small className="muted">전환이 멈춘 동안에는 자동 가져오기를 하지 않으므로, 다시 예약하면 지금 올라와 있는 가장 새 자료로 처음부터 다시 바꿉니다.</small>
              </p>
            ) : (
              <p className="mt8">
                반영된 예전 인트라넷 자료: <b>{shown ? dumpWhen(shown) : "아직 없음"}</b>
              </p>
            )}
            {"why" in target && <p><span className="chip warn">예약할 수 없음</span> {target.why}</p>}
            {pick && editors.length > 0 && (
              <p className="flash error" role="alert">
                최근 {CUTOVER_QUIET_MIN}분 안에 새 인트라넷에서 저장했거나 저장을 시도한 사람이 있습니다: <b>{editors.map((e) => e.name).join(", ")}</b> ({editors.length}명).
                지금 예약하면 이 사람들도 전환이 끝날 때까지 저장하지 못합니다({pace.next} 때 시작해 20분쯤. 앞 가져오기가 길어지거나 실패하면 더 늦어질 수 있음). 입력을 멈추게 한 뒤 예약하세요.
              </p>
            )}
            {pick && (
              <p className="inline">
                <input type="hidden" name="dump_ref" value={pick} />
                <input type="hidden" name="seen" value={cutoverSeen(cut)} />
                {editors.map((e) => <input key={e.id} type="hidden" name="editor" value={e.id} />)}
                <label><FieldName req>확인</FieldName> <input name="confirm" required pattern="\s*전환\s*" title="전환" placeholder="전환" autoComplete="off" className="w80" /></label>
                <ConfirmButton className="btn danger" message={`예전 인트라넷 자료(${dumpWhen(pick)})로 바꿉니다. 시험으로 입력한 업무 자료(프로젝트·견적 항목·페이먼트·법인카드 사용·캘린더·리저브·연차 등)가 사라지고, 되돌릴 수 없습니다. 그대로 남는 것: ${CUTOVER_KEEP}.${editors.length ? ` 최근 ${CUTOVER_QUIET_MIN}분 안에 저장한 ${editors.map((e) => e.name).join(", ")}(${editors.length}명)도 저장이 막힙니다.` : ""} 전환을 예약할까요?`}>전환 예약</ConfirmButton>
              </p>
            )}
          </ActionForm>
        )}
      </section>
    </>
  );
}
