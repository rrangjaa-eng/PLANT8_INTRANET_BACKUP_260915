import Link from "next/link";
import { requireAdminTeam } from "@/lib/session";
import { sp } from "@/lib/form";
import { showStamp } from "@/lib/dates";
import { RENUMBER_FROM_YY } from "@/lib/projectCode";
import { cutoverRef, cutoverWipeCounts, getCutover, getSyncState, recentSyncLog, syncHealth } from "@/lib/cutover";
import { dumpWhen } from "@/lib/syncDump";
import { Flash } from "@/components/Flash";
import { ConfirmButton } from "@/components/Confirm";
import { cancelCutoverAction, requestCutoverAction } from "./actions";
import { ActionForm } from "@/components/ActionForm";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "자료 가져오기·전환" };

export const dynamic = "force-dynamic";

const TABLE: Record<string, string> = {
  fone_project: "프로젝트", QUOTATION_LINE: "견적 줄", QUOTATION_PAYMENT: "페이먼트", CARD_USED: "법인카드 사용",
  fone_member: "직원", fone_partners: "협력업체", fone_client: "클라이언트", fone_card: "법인카드", REPORT_CATEGORY1: "비용 분류(대)", REPORT_CATEGORY2: "비용 분류(소)",
};
const STATUS: Record<string, string> = { requested: "예약됨 (다음 자동 가져오기 때 시작)", running: "진행 중 (자료를 바꾸는 중이니 입력하지 마세요)", done: "끝남", failed: "실패 (아무것도 바뀌지 않음)", broken: "멈춤 (자료가 일부만 바뀌었을 수 있어 저장을 막아 둠. 다시 예약하세요)", canceled: "취소됨" };

export default async function SyncPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdminTeam();
  const q = sp(await searchParams);
  const [cut, log, health, state] = await Promise.all([getCutover(), recentSyncLog(200), syncHealth(), getSyncState()]);
  const failing = health.failed && (!health.checked || health.failed.run_at > health.checked.run_at);
  const runs = log.filter((r) => r.kind === "실행").slice(0, 10);
  const notes = log.filter((r) => r.kind !== "실행").slice(0, 100);
  const pending = cut?.status === "requested" || cut?.status === "running";
  const done = cut?.status === "done";
  const wipes = done || pending ? [] : await cutoverWipeCounts();
  // 전환은 이 화면에 보인 자료 그대로 한다(G5-02). 보통은 반영된 자료(새 자료가 반영 전이면 예약을 받지 않음),
  // 멈춤에서 다시 예약할 때는 버킷의 가장 새 자료다(cutoverRef 한 곳에서 정한다)
  const shown = state?.imported_ref ?? null;
  const broken = cut?.status === "broken";
  const target = cutoverRef(cut?.status, state);
  const pick = "ref" in target ? target.ref : null;
  return (
    <>
      <div className="head">
        <h1>자료 가져오기·전환</h1>
        <Link className="btn" href="/settings">시스템 설정으로</Link>
      </div>
      <Flash q={q} />

      <section className="panel">
        <h2>자동 가져오기</h2>
        <p className="muted">
          {done
            ? "전환이 끝나 자동 가져오기는 멈췄습니다."
            : "15분마다 예전 인트라넷에서 추가·수정·삭제된 것만 가져옵니다. 이 시스템에서 입력한 자료와 구버전(2025·2026) 자료는 지우지 않습니다."}
        </p>
        {!done && (
          <p>
            반영된 예전 인트라넷 자료: <b>{shown ? dumpWhen(shown) : "아직 없음"}</b>
            {state?.pending_ref && <> · <span className="chip warn">반영 전</span> 새 자료 {dumpWhen(state.pending_ref)}</>}
            {state && <> <span className="muted">(마지막으로 살펴본 때 {showStamp(state.checked_at)})</span></>}
            <br /><small className="muted">예전 인트라넷 서버는 자료가 바뀌었을 때만 15분마다 자료를 떠서 보냅니다. 이 시각은 그 자료를 뜬 때입니다.</small>
          </p>
        )}
        {!done && (health.checked || health.failed) && (
          <p>
            {health.checked && <>마지막으로 성공한 때: <b>{showStamp(health.checked.run_at)}</b> <span className="muted">({health.checked.detail})</span></>}
            {failing && health.failed && (
              <>
                {health.checked && <br />}
                <span className="chip bad">실패</span> {showStamp(health.failed.run_at)} <span className="prewrap">{health.failed.detail}</span>
                <br /><small className="muted">실패한 뒤로는 예전 인트라넷 자료가 넘어오지 않고 있습니다. 다음 회차에 저절로 다시 시도합니다. 계속되면 개발 담당에게 이 글자를 그대로 알려 주세요.</small>
              </>
            )}
          </p>
        )}
        {runs.length === 0 ? (
          <p className="muted">아직 가져온 기록이 없습니다. (예전 인트라넷에 바뀐 것이 있을 때만 기록이 남습니다.)</p>
        ) : (
          <table>
            <thead><tr><th className="w130">언제</th><th>결과</th></tr></thead>
            <tbody>{runs.map((r) => <tr key={r.id}><td>{showStamp(r.run_at)}</td><td>{r.detail}</td></tr>)}</tbody>
          </table>
        )}
      </section>

      <section className="panel">
        <h2>확인이 필요한 건</h2>
        <p className="muted">
          양쪽에서 같은 건을 고쳤거나, 양쪽에 따로 입력한 것으로 보이는 건입니다. 자동으로 합치거나 지우지 않으니 직접 확인해 주세요.
        </p>
        {notes.length === 0 ? (
          <p className="muted">없습니다.</p>
        ) : (
          <table>
            <thead><tr><th className="w130">언제</th><th className="w80">구분</th><th className="w110">자료</th><th className="w90">번호</th><th>내용</th></tr></thead>
            <tbody>
              {notes.map((r) => (
                <tr key={r.id}>
                  <td>{showStamp(r.run_at)}</td>
                  <td><span className={`chip ${["중복의심", "번호중복", "번호부여"].includes(r.kind) ? "warn" : "bad"}`}>{r.kind}</span></td>
                  <td>{TABLE[r.tbl] ?? r.tbl}</td>
                  <td>{r.tbl === "fone_project" ? <Link href={`/projects/${r.pk}/edit`}>{r.pk}</Link> : r.pk}</td>
                  <td>{r.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="panel" id="cutover">
        <h2>전환 (넘어가는 날 한 번)</h2>
        {cut && (
          <p>
            상태: <b>{STATUS[cut.status] ?? cut.status}</b>
            {cut.requested_at && <> · 예약 {showStamp(cut.requested_at)}{cut.requested_name ? ` (${cut.requested_name})` : ""}</>}
            {cut.started_at && <> · 시작 {showStamp(cut.started_at)}</>}
            {cut.finished_at && <> · 끝 {showStamp(cut.finished_at)}</>}
          </p>
        )}
        {cut?.message && <p className={`${cut.status === "failed" || cut.status === "broken" ? "chip bad" : "muted"} prewrap`}>{cut.message}</p>}
        {done ? (
          <p>이 시스템은 이제 예전 인트라넷 자료와 구버전 자료로 운영 중입니다. 다시 전환할 수 없습니다.</p>
        ) : pending ? (
          <ActionForm action={cancelCutoverAction}>
            <p className="muted">
              {cut?.status === "running"
                ? "자료를 바꾸는 중입니다. 보통 20분 안에 끝납니다. 이 화면을 새로 고쳐 「끝남」이 되면 입력을 시작하세요. 그동안은 저장이 막혀 있습니다."
                : <><b>{cut?.dump_ref ? dumpWhen(cut.dump_ref) : "-"}</b> 예전 인트라넷 자료로 다음 자동 가져오기(매시 5·20·35·50분) 때 바꿉니다. 그 사이 예전 인트라넷에 입력이 있어 새 자료가 올라오면 아무것도 바꾸지 않고 「실패」로 끝납니다. 시작되기 전에는 취소할 수 있습니다. 예약한 뒤로는 저장이 막혀 있습니다.</>}
            </p>
            {cut?.status === "requested" && <ConfirmButton className="btn" message="전환 예약을 취소할까요?">예약 취소</ConfirmButton>}
          </ActionForm>
        ) : (
          <ActionForm action={requestCutoverAction}>
            <p>
              이 시스템을 예전 인트라넷 대신 쓰기 시작하는 날 누릅니다. 실행되면 <b>지금까지 이 시스템에서 시험 삼아 입력·수정한 자료가 모두 사라지고</b>,
              예전 인트라넷의 마지막 자료와 구버전(2025·2026) 자료만 남습니다. 그 뒤 자동 가져오기는 멈춥니다. <b>되돌릴 수 없습니다</b>(실행 직전에 백업은 만들어 둡니다).
            </p>
            <ol>
              <li>먼저 예전 인트라넷 입력과 이 시스템 입력을 모두 멈추고 <b>20분 이상</b> 기다립니다. (마지막 입력까지 자동으로 넘어오는 시간)</li>
              <li>
                아래 <b>반영된 예전 인트라넷 자료</b> 시각이 예전 인트라넷에서 <b>마지막으로 입력한 시각보다 뒤</b>인지 봅니다. 뒤면 마지막 입력까지 들어 있습니다.
                앞이면 아직 넘어오지 않은 것이니 15분 뒤 화면을 새로 고쳐 다시 봅니다.
                <br /><small className="muted">예) 마지막 입력 14:02 → 「2026.12.20 14:15」면 들어 있음, 「2026.12.20 13:45」면 아직 안 넘어옴</small>
              </li>
              <li>아래 표를 확인하고, 확인 칸에 「전환」이라고 적은 뒤 단추를 누릅니다. 다음 자동 가져오기(매시 5·20·35·50분) 때 <b>이 화면에 보인 그 자료로</b> 바꿉니다. 예약 뒤 예전 인트라넷에 입력이 있어 새 자료가 올라오면 아무것도 바꾸지 않고 「실패」로 끝납니다. 이 화면에서 상태가 「끝남」이 되면 입력을 시작합니다. 예약한 때부터 끝날 때까지 이 시스템은 저장을 받지 않습니다(로그인과 조회는 됩니다).</li>
            </ol>
            <table>
              <thead><tr><th className="w150">전환하면</th><th>무엇이</th></tr></thead>
              <tbody>
                <tr><td><span className="chip yes">그대로 남음</span></td><td>시스템 설정, 이 시스템에서 바꾼 비밀번호, 변경 기록, 업체에 나눠 채운 은행·계좌번호·예금주</td></tr>
                <tr><td><span className="chip warn">예전 인트라넷 것으로 바뀜</span></td><td>프로젝트, 견적 줄, 페이먼트, 법인카드 사용, 직원, 협력업체, 클라이언트, 법인카드, 비용 분류. 이 시스템에서 시험으로 새로 만들거나 고친 것은 사라집니다(새로 만든 비용 분류 포함). 이 시스템에서 지운 예전 프로젝트는 다시 지워지고, {2000 + RENUMBER_FROM_YY}년 번호부터 겹치거나 빠진 프로젝트 번호에는 새 번호가 붙습니다.</td></tr>
                <tr>
                  <td><span className="chip bad">모두 지워짐</span></td>
                  <td>
                    {wipes.map((w) => `${w.label} ${w.n.toLocaleString("ko-KR")}건`).join(" · ")}
                    <br /><small className="muted">시험 자료의 번호에 붙은 기록이라 남기면 다른 자료에 잘못 붙습니다. 전환 뒤에 다시 입력해야 하는 것이 있으면 전환 전에 따로 적어 두세요.</small>
                  </td>
                </tr>
              </tbody>
            </table>
            {broken ? (
              <p className="mt8">
                바꿀 예전 인트라넷 자료: <b>{pick ? dumpWhen(pick) : "아직 없음"}</b>
                <br /><small className="muted">전환이 멈춘 동안에는 자동 가져오기를 하지 않으므로, 다시 예약하면 지금 올라와 있는 가장 새 자료로 처음부터 다시 바꿉니다.</small>
              </p>
            ) : (
              <p className="mt8">
                반영된 예전 인트라넷 자료: <b>{shown ? dumpWhen(shown) : "아직 없음"}</b>
                {state?.pending_ref && <><br /><span className="chip warn">반영 전</span> 새 자료({dumpWhen(state.pending_ref)})가 올라와 아직 반영 전입니다. 다음 자동 가져오기 뒤 화면을 새로 고쳐 시각을 확인하고 예약하세요.</>}
                {!shown && <><br /><small className="muted">자동 가져오기가 한 번 성공한 뒤에 예약할 수 있습니다.</small></>}
              </p>
            )}
            {pick && (
              <p className="inline">
                <input type="hidden" name="dump_ref" value={pick} />
                <label>확인: <input name="confirm" placeholder="전환" autoComplete="off" className="w80" /></label>
                <ConfirmButton className="btn danger" message={`예전 인트라넷 자료(${dumpWhen(pick)})로 바꿉니다. 시험으로 입력한 자료가 모두 사라지고, 되돌릴 수 없습니다. 전환을 예약할까요?`}>전환 예약</ConfirmButton>
              </p>
            )}
          </ActionForm>
        )}
      </section>
    </>
  );
}
