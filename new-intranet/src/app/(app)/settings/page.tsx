import Link from "next/link";
import { requireAdminTeam } from "@/lib/session";
import { sp } from "@/lib/form";
import { DATE_RANGE, kstTodayIso, kstYear, showStamp, YEAR_MAX, YEAR_MIN } from "@/lib/dates";
import { readSettingsNow, settingsVer } from "@/lib/settings";
import { smtpConfig } from "@/lib/mail";
import { isMailPort, MAIL_PORTS, SECTION_KEYS, TEAM_RENAME_WAIT } from "@/lib/settingsRules";
import { cutoverDone } from "@/lib/cutover";
import { MGMT_SUBTEAMS, nameKey, PLAN_TEAM } from "@/lib/roles";
import { memberCountBySubteam } from "@/lib/repo/members";
import { projectYears } from "@/lib/repo/projects";
import { recentMailLog } from "@/lib/repo/payments";
import { Flash } from "@/components/Flash";
import { REASON_ETC } from "@/lib/reasons";
import { TaxRulesEditor } from "@/components/TaxRulesEditor";
import { ScrollTo } from "@/components/ScrollTo";
import { ConfirmButton } from "@/components/Confirm";
import { renameTeamAction, reserveMenuAction, saveSettingsAction, testMailAction } from "./actions";
import { closeBlock } from "@/lib/reserveRules";
import { ledgerTotals } from "@/lib/repo/reserve";
import { won } from "@/lib/money";
import { DateInput } from "@/components/DateInput";
import { ActionForm } from "@/components/ActionForm";
import { logError } from "@/lib/log";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "시스템 설정" };

const SECTIONS = [
  ["notice", "공지"],
  ["years", "목록 연도"],
  ["teams", "팀 목록"],
  ["payment", "페이먼트"],
  ["mail", "반려 메일"],
  ["login", "로그인·비밀번호"],
  ["screen", "화면"],
  ["reserve", "리저브 메뉴"],
] as const;

const MAIL_STATUS: Record<string, string> = { sent: "발송", failed: "실패", skipped: "미발송" };

export default async function SettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireAdminTeam();
  const q = sp(await searchParams);
  const st = await readSettingsNow();
  const thisYear = kstYear();
  const [years, counts, mailLog, renameOpen, reserveT] = await Promise.all([
    projectYears(thisYear),
    memberCountBySubteam(),
    // 읽지 못하면 「보낸 메일 없음」과 구분해 화면에 알린다(빈 목록으로 보이지 않게)
    recentMailLog(8).catch((e): null => {
      logError("settings", "메일 기록을 읽지 못함", e);
      return null;
    }),
    cutoverDone(),
    ledgerTotals(),
  ]);
  const reserveBlock = closeBlock(reserveT);
  const smtp = smtpConfig(st);
  const inSec = (id: string) => q.sec === id;
  const known = SECTIONS.some(([id]) => id === q.sec);
  // 완료·오류 문구는 저장한 묶음 바로 위에 보여 준다 (긴 화면에서 찾아 올라가지 않게)
  const flashAt = (id: string) => (inSec(id) ? <Flash q={q} /> : null);
  // 고치고 저장하지 않은 묶음 표시. 어느 폼을 고쳤는지는 InputGuard 가 폼에 data-dirty 로 달고, 보일지는 globals.css 가 정한다
  const unsaved = <span className="chip warn unsaved-mark">미저장</span>;
  const Section = ({ id, children }: { id: string; children: React.ReactNode }) => (
    <section className="panel anchor set-sec" id={id}>
      <h2>{SECTIONS.find(([k]) => k === id)?.[1]} {unsaved}</h2>
      {flashAt(id)}
      {children}
    </section>
  );
  const Save = () => (
    <div className="full inline">
      <button className="btn primary" type="submit">이 묶음 저장</button>
      {unsaved}
    </div>
  );

  return (
    <>
      <div className="head">
        <h1>시스템 설정</h1>
        <span className="inline">
          <Link className="btn" href="/settings/categories">비용 분류 관리</Link>
          <Link className="btn" href="/settings/audit">변경 기록 보기</Link>
          <Link className="btn" href="/settings/sync">자료 가져오기·전환</Link>
        </span>
      </div>
      {!known && <Flash q={q} />}
      {known && (q.msg || q.error) && <ScrollTo id={q.sec} />}
      <p className="muted">
        관리팀만 볼 수 있는 화면입니다. 묶음마다 따로 저장하며, 칸에 별도 안내가 없으면 저장하는 즉시 적용됩니다. 수정하고 아직 저장하지 않은 묶음에는 「미저장」이 붙습니다. 변경한 직원과 내용은 「변경 기록」에 남습니다.
      </p>
      <nav className="inline wrap-row mb10" aria-label="설정 묶음">
        {SECTIONS.map(([id, label]) => <a key={id} className="btn small" href={`#${id}`}>{label}</a>)}
      </nav>

      <Section id="notice">
        <ActionForm ver={settingsVer(st, SECTION_KEYS.notice)} action={saveSettingsAction} className="form">
          <input type="hidden" name="section" value="notice" />
          <label className="label" htmlFor="st-notice">공지</label>
          <span>
            <textarea id="st-notice" name="notice" rows={3} maxLength={300} defaultValue={st.notice} placeholder="예: 이번 달 마감은 25일입니다." />
            <small className="muted">모든 직원의 모든 화면 맨 위에 표시됩니다. 열어 둔 화면에도 1분 안에 표시됩니다. 비우고 저장하면 사라집니다.</small>
          </span>
          <label className="label" htmlFor="st-noticeUntil">공지 종료일</label>
          <span>
            <DateInput id="st-noticeUntil" name="noticeUntil" defaultValue={st.noticeUntil} min={DATE_RANGE.min} max={DATE_RANGE.max} />
            <small className="muted"> 이날까지 표시됩니다. 비워 두면 삭제할 때까지 표시됩니다.</small>
            {st.notice && st.noticeUntil && st.noticeUntil < kstTodayIso() && <small className="chip warn"> 종료일이 지나 현재는 표시되지 않습니다.</small>}
          </span>
          <Save />
        </ActionForm>
      </Section>

      <Section id="years">
        <ActionForm ver={settingsVer(st, SECTION_KEYS.years)} action={saveSettingsAction} className="form">
          <input type="hidden" name="section" value="years" />
          <label className="label" htmlFor="st-yearFrom">목록 연도 칸 첫 해</label>
          <span>
            <input id="st-yearFrom" name="yearFrom" data-together="years" type="number" min={YEAR_MIN} max={YEAR_MAX} defaultValue={st.yearFrom ?? ""} placeholder="자동" className="w110" />
            <small className="muted"> 비워 두면 프로젝트가 있는 해부터 표시합니다. (프로젝트가 없는 해는 건너뜁니다)</small>
          </span>
          <label className="label" htmlFor="st-yearTo">목록 연도 칸 마지막 해</label>
          <span>
            <input id="st-yearTo" name="yearTo" data-together="years" type="number" min={YEAR_MIN} max={YEAR_MAX} defaultValue={st.yearTo ?? ""} placeholder="자동" className="w110" />
            <small className="muted"> 비워 두면 해마다 자동으로 내년까지 늘어납니다. 그 뒤 해라도 프로젝트가 있으면 항상 표시됩니다.</small>
          </span>
          <span className="label">지금 연도 칸</span>
          <span>{years.join(" · ")} ({years.length}개) · 프로젝트·페이먼트 목록, 회계 원장 대조표, 이월 후보에 사용됩니다. 법인카드 목록의 연도 칸은 사용일 기준이고, 사용 내역이 있는 해가 표시됩니다.</span>
          <span className="label">프로젝트 번호</span>
          <span className="muted">번호 앞 두 자리는 행사 시작일의 해로 자동으로 정해지고, 한 번 받은 번호는 바꿀 수 없습니다. 여기서 따로 정할 것은 없습니다.</span>
          <Save />
        </ActionForm>
      </Section>

      <Section id="teams">
        <ActionForm ver={settingsVer(st, SECTION_KEYS.teams)} action={saveSettingsAction} className="form">
          <input type="hidden" name="section" value="teams" />
          <label className="label" htmlFor="st-teams">{PLAN_TEAM} 팀</label>
          <span>
            <textarea id="st-teams" name="teams" rows={Math.max(5, st.teams.length + 1)} defaultValue={st.teams.join("\n")} required />
            <br />
            <small className="muted">한 줄에 한 팀씩 입력합니다. 입력한 순서대로 선택 목록에 표시됩니다. {MGMT_SUBTEAMS.join("·")}은 고정이라 입력하지 않습니다.</small>
          </span>
          <span className="label">팀별 직원 수</span>
          <span>
            {[...st.teams, ...MGMT_SUBTEAMS].map((t) => `${t} ${counts.get(nameKey(t)) ?? 0}명`).join(" · ")}
            <br />
            <small className="muted">직원이 남아 있는 팀은 제외할 수 없습니다. 팀 이름을 바꿀 때는 위 칸에서 수정하지 말고 아래 「팀 이름 바꾸기」를 사용해 주세요. 프로젝트 등록의 「담당 팀」 칸에는 직원이 한 명 이상 있는 팀만 표시됩니다.</small>
          </span>
          <Save />
        </ActionForm>
        {renameOpen ? (
          <ActionForm action={renameTeamAction} className="form mt12">
            <label className="label" htmlFor="st-team-from">팀 이름 바꾸기</label>
            <span className="inline">
              <select id="st-team-from" name="from" required defaultValue="" aria-label="이름을 바꿀 팀">
                <option value="" disabled>팀 선택</option>
                {st.teams.map((t) => <option key={t}>{t}</option>)}
              </select>
              <input name="to" maxLength={20} required placeholder="새 팀 이름" aria-label="새 팀 이름" />
              <ConfirmButton className="btn" message="이 팀의 직원·프로젝트·법인카드와 페이먼트의 결재 팀에 저장된 팀 이름이 모두 새 이름으로 바뀝니다. 바꾸시겠습니까?">이름 바꾸기</ConfirmButton>
              <small className="muted">그 팀 직원·팀장과 이미 등록된 프로젝트·법인카드의 팀 이름, 페이먼트에 저장된 결재 팀이 함께 바뀌어, 보이는 범위와 팀장 결재가 그대로 이어집니다.</small>
            </span>
          </ActionForm>
        ) : (
          <div className="form mt12">
            <span className="label">팀 이름 바꾸기</span>
            <span className="muted">{TEAM_RENAME_WAIT}</span>
          </div>
        )}
      </Section>

      <Section id="payment">
        <ActionForm ver={settingsVer(st, SECTION_KEYS.payment)} action={saveSettingsAction} className="form">
          <input type="hidden" name="section" value="payment" />
          <div className="full">
            <b>세금 구분과 계산식</b>
            {st.taxRulesBroken && <p className="flash error" role="alert">저장된 세금 구분을 읽지 못해 지금은 기본 세율로 계산하고 있습니다({st.taxRulesBroken}). 아래 목록을 확인해 다시 저장해 주세요.</p>}
            <TaxRulesEditor rules={st.taxRules.filter((r) => !r.off)} />
            <small className="muted taxrules-help">
              페이먼트의 「세금」 칸에서 선택하는 목록입니다. 공급가(항목 실행가 합계)에서 지급 금액의 계산 방법을 구분마다 정합니다.<br />
              · 「세액 가산」「세액 차감」은 식이 세액입니다. 예: <code>반올림(공급가 * 10%)</code><br />
              · 「지급 금액 계산식」은 식의 결과가 곧 지급 금액입니다. 예: <code>공급가 * 0.967</code> (사업소득 3.3% 공제), <code>공급가 * 0.78</code> (기타소득 22% 공제)<br />
              · 식에 사용할 수 있는 항목: <code>공급가</code>, 숫자, <code>+ - * /</code>, 괄호, <code>10%</code>, <code>반올림( )</code> <code>올림( )</code> <code>버림( )</code> <code>절사10( )</code>(10원 미만 버림) <code>절사100( )</code> <code>절사1000( )</code>. 따로 지정하지 않으면 원 미만은 반올림합니다.<br />
              · 식을 바꿔도 이미 저장한 페이먼트의 금액은 바뀌지 않고, 「실행가와 다름」 표시도 바꾸기 전 식으로 봅니다. 바꾼 식은 그 뒤에 저장하는 페이먼트부터 적용됩니다. 페이먼트에서는 세액을 직접 수정할 수 있고, 지급 금액은 「공급가 ± 세액」으로 자동 계산됩니다.<br />
              · 이름을 바꾸면 예전 이름으로 저장된 페이먼트도 같은 구분으로 이어집니다(이름 칸 아래 「예전 이름」). 구분을 삭제하면 새 페이먼트에서는 선택할 수 없지만, 그 이름으로 이미 저장된 페이먼트는 삭제 전 식 그대로 계산합니다.
            </small>
          </div>
          <label className="label" htmlFor="st-payDateReasons">지급희망일 사유</label>
          <span>
            <textarea id="st-payDateReasons" name="payDateReasons" rows={Math.max(4, st.payDateReasons.length + 1)} defaultValue={st.payDateReasons.join("\n")} />
            <br />
            <small className="muted">페이먼트에 지급희망일을 입력하면 이 목록에서 사유를 선택해야 저장됩니다. 한 줄에 하나씩. 「{REASON_ETC}」은 끝에 항상 표시되어 입력하지 않습니다.</small>
          </span>
          <label className="label" htmlFor="st-rejectReasons">반려 사유</label>
          <span>
            <textarea id="st-rejectReasons" name="rejectReasons" rows={Math.max(4, st.rejectReasons.length + 1)} defaultValue={st.rejectReasons.join("\n")} />
            <br />
            <small className="muted">페이먼트를 반려할 때 이 목록에서 선택합니다. 한 줄에 하나씩. 「{REASON_ETC}」은 끝에 항상 표시됩니다. 목록을 바꿔도 이미 남은 사유는 그대로 표시됩니다.</small>
          </span>
          <Save />
        </ActionForm>
      </Section>

      <Section id="mail">
        <p className={smtp ? "muted" : "error"} style={{ marginTop: 0 }}>
          {smtp
            ? `지금 상태: 메일 서버 ${smtp.host}:${smtp.port} (${smtp.source}에서 읽음), 발신 주소 ${smtp.from || "없음"}${st.mailOn ? "" : " · 발송은 꺼져 있음"}`
            : "지금 상태: 메일 서버가 정해지지 않아 반려 메일이 발송되지 않습니다. 아래 칸을 채우고 저장한 뒤 시험 발송으로 확인해 주세요."}
        </p>
        <ActionForm ver={settingsVer(st, SECTION_KEYS.mail)} action={saveSettingsAction} className="form">
          <input type="hidden" name="section" value="mail" />
          <label className="label" htmlFor="st-mailOn">반려 메일 발송</label>
          <span>
            <select id="st-mailOn" name="mailOn" defaultValue={st.mailOn ? "Y" : "N"}>
              <option value="Y">켜기 (반려하면 등록자에게 메일)</option>
              <option value="N">끄기</option>
            </select>
          </span>
          <label className="label" htmlFor="st-smtpHost">메일 서버 주소</label>
          <input id="st-smtpHost" name="smtpHost" data-together="smtp" defaultValue={st.smtpHost} maxLength={200} placeholder="예: smtp.gmail.com" autoComplete="off" />
          <label className="label" htmlFor="st-smtpPort">포트</label>
          <span>
            <select id="st-smtpPort" name="smtpPort" data-together="smtp" defaultValue={isMailPort(st.smtpPort) ? String(st.smtpPort) : "587"} style={{ width: 110 }}>
              {MAIL_PORTS.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
            <small className="muted"> 보통 587 (465이면 보안 연결로 자동 전환){isMailPort(st.smtpPort) ? "" : ` · 저장된 포트 ${st.smtpPort}은 사용할 수 없어 587로 표시합니다. 저장해야 바뀝니다.`}</small>
          </span>
          <label className="label" htmlFor="st-smtpUser">메일 계정</label>
          <input id="st-smtpUser" name="smtpUser" data-together="smtp" defaultValue={st.smtpUser} maxLength={200} placeholder="메일 서버에 로그인하는 계정" autoComplete="off" />
          <label className="label" htmlFor="st-pass">메일 비밀번호</label>
          <span>
            <input id="st-pass" name="pass" type="password" maxLength={200} autoComplete="new-password" placeholder={st.smtpPass ? "저장돼 있음 · 바꿀 때만 입력" : "미등록"} />
            {st.smtpPass && <label className="inline" style={{ display: "inline-flex", marginLeft: 8 }}><input type="checkbox" name="passClear" value="Y" /> 저장된 비밀번호 삭제</label>}
            <br />
            <small className="muted">저장한 비밀번호는 화면에 다시 표시하지 않고 변경 기록에도 값이 남지 않습니다. Gmail·네이버웍스는 「앱 비밀번호」를 사용합니다.</small>
          </span>
          <label className="label" htmlFor="st-mailFrom">발신 주소</label>
          <input id="st-mailFrom" name="mailFrom" type="email" pattern="[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+" title="예: hong@plant8.co.kr" defaultValue={st.mailFrom} maxLength={200} placeholder="비워 두면 메일 계정과 같음" />
          <label className="label" htmlFor="st-mailPrefix">제목 머리말</label>
          <span>
            <input id="st-mailPrefix" name="mailPrefix" defaultValue={st.mailPrefix} maxLength={50} placeholder={`[${st.siteName} 인트라넷]`} />
            <small className="muted"> 따로 수정해 저장하기 전에는 「화면」 묶음의 화면 이름을 따라갑니다.</small>
          </span>
          <label className="label" htmlFor="st-siteUrl">인트라넷 주소</label>
          <span>
            <input id="st-siteUrl" name="siteUrl" defaultValue={st.siteUrl} maxLength={200} placeholder="https://..." style={{ width: "min(420px, 100%)" }} />
            <br />
            <small className="muted">입력해 두면 반려 메일 본문에 해당 페이먼트로 가는 링크가 포함됩니다.</small>
          </span>
          <Save />
        </ActionForm>
        <ActionForm action={testMailAction} data-nodirty="" className="form" style={{ marginTop: 12 }}>
          <label className="label" htmlFor="st-to">시험 발송</label>
          <span className="inline">
            <input id="st-to" name="to" type="email" pattern="[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+" title="예: hong@plant8.co.kr" defaultValue={me.neo_mail ?? ""} required maxLength={200} placeholder="수신 메일 주소" />
            <button className="btn" type="submit">시험 메일 보내기</button>
            <small className="muted">저장된 설정으로 한 건 발송합니다. 위 칸을 바꿨다면 먼저 저장해 주세요.</small>
          </span>
        </ActionForm>
        {mailLog === null && <p className="flash error" style={{ marginTop: 12 }}>메일 발송 기록을 읽지 못했습니다. 잠시 뒤 다시 열어 보고, 계속되면 현재 시각을 시스템 담당에게 전달해 주세요.</p>}
        {mailLog && mailLog.length > 0 && (
          <details style={{ marginTop: 12 }} open={mailLog[0].status === "failed"}>
            <summary>최근 메일 발송 기록 {mailLog.length}건</summary>
            <div className="tbl-wrap">
              <table>
                <thead><tr><th>일시</th><th>수신자</th><th>제목</th><th>결과</th><th>실패 원인</th></tr></thead>
                <tbody>
                  {mailLog.map((l, i) => (
                    <tr key={i}>
                      <td>{showStamp(l.created_at)}</td>
                      <td>{l.to_addr || <span className="muted">없음</span>}</td>
                      <td className="wrap">{l.subject}</td>
                      <td><span className={`chip ${l.status === "sent" ? "ok" : l.status === "failed" ? "bad" : "warn"}`}>{MAIL_STATUS[l.status] ?? l.status}</span></td>
                      <td className="wrap">{l.error ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        )}
      </Section>

      <Section id="login">
        <ActionForm ver={settingsVer(st, SECTION_KEYS.login)} action={saveSettingsAction} className="form">
          <input type="hidden" name="section" value="login" />
          <label className="label" htmlFor="st-sessionHours">로그인 유지 시간</label>
          <span>
            <input id="st-sessionHours" name="sessionHours" type="number" min={1} max={720} defaultValue={st.sessionHours} required className="w110" /> 시간
            <small className="muted"> 로그인한 뒤 이 시간이 지나면 다시 로그인해야 합니다. (기본 24시간, 예전 인트라넷과 같음) 바꾼 값은 다음 로그인부터 적용됩니다.</small>
          </span>
          <label className="label" htmlFor="st-passMin">비밀번호 최소 글자 수</label>
          <span>
            <input id="st-passMin" name="passMin" type="number" min={4} max={32} defaultValue={st.passMin} required className="w110" /> 자
            <small className="muted"> 새로 설정하거나 변경하는 비밀번호에만 적용됩니다. 현재 사용하는 비밀번호는 그대로 사용할 수 있습니다.</small>
          </span>
          <Save />
        </ActionForm>
      </Section>

      <Section id="screen">
        <ActionForm ver={settingsVer(st, SECTION_KEYS.screen)} action={saveSettingsAction} className="form">
          <input type="hidden" name="section" value="screen" />
          <label className="label" htmlFor="st-siteName">화면 이름</label>
          <span>
            <input id="st-siteName" name="siteName" defaultValue={st.siteName} required maxLength={20} />
            <small className="muted"> 왼쪽 위 파란 칸과 브라우저 탭에 표시되는 이름</small>
          </span>
          <label className="label" htmlFor="st-siteShort">짧은 이름</label>
          <span>
            <input id="st-siteShort" name="siteShort" defaultValue={st.siteShort} required maxLength={4} className="w110" />
            <small className="muted"> 왼쪽 메뉴를 좁혔을 때 파란 칸에 표시되는 이름</small>
          </span>
          <span className="label">페이지당 건수</span>
          <span className="inline wrap-row">
            {([
              ["perProjects", "프로젝트", st.perProjects],
              ["perPayments", "페이먼트", st.perPayments],
              ["perCards", "법인카드", st.perCards],
              ["perPartners", "업체", st.perPartners],
              ["perAudit", "변경 기록", st.perAudit],
            ] as const).map(([k, label, v]) => (
              <label key={k} className="inline">{label} <input name={k} type="number" min={5} max={200} defaultValue={v} required className="w80" /></label>
            ))}
          </span>
          <Save />
        </ActionForm>
      </Section>

      <Section id="reserve">
        <p>
          지금 <b>{st.reserveOn ? "열림" : "닫힘"}</b>
          {st.reserveOn && <> · 잔액 {won(reserveT.left)}원 · 사용 예정 {reserveT.plannedCount}건</>}
        </p>
        <ActionForm action={reserveMenuAction} className="form">
          <input type="hidden" name="on" value={st.reserveOn ? "N" : "Y"} />
          {st.reserveOn
            ? reserveBlock
              ? <><button className="btn" type="submit" disabled>메뉴 닫기</button><small className="muted full">{reserveBlock}</small></>
              : <ConfirmButton className="btn" message={"리저브 메뉴를 닫으시겠습니까?\n왼쪽 메뉴와 리저브 화면이 모두 숨겨집니다. 입력해 둔 기록은 그대로 유지되고, 다시 열면 그대로 표시됩니다."}>메뉴 닫기</ConfirmButton>
            : <button className="btn primary" type="submit">메뉴 열기</button>}
        </ActionForm>
      </Section>
    </>
  );
}
