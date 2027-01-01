import Link from "next/link";
import { FieldName } from "@/components/FieldName";
import { requireAdminTeam } from "@/lib/session";
import { sp } from "@/lib/form";
import { DATE_RANGE, kstTodayIso, kstYear, showStamp, YEAR_MAX, YEAR_MIN } from "@/lib/dates";
import { readSettingsNow, settingsVer } from "@/lib/settings";
import { MAIL_UNSURE, smtpConfig } from "@/lib/mail";
import { isMailPort, MAIL_PORTS, SECTION_KEYS, SECTION_NAME, sectionSave, TEAM_RENAME_WAIT, type SettingsSection } from "@/lib/settingsRules";
import { cutoverDone } from "@/lib/cutover";
import { MGMT_SUBTEAMS, nameKey, PLAN_TEAM } from "@/lib/roles";
import { memberCountBySubteam } from "@/lib/repo/members";
import { projectYears } from "@/lib/repo/projects";
import { recentMailLog } from "@/lib/repo/payments";
import { Flash } from "@/components/Flash";
import { TaxRulesEditor } from "@/components/TaxRulesEditor";
import { ScrollTo } from "@/components/ScrollTo";
import { JumpPick } from "@/components/JumpDown";
import { ConfirmButton } from "@/components/Confirm";
import { renameTeamAction, leaveMenuAction, reserveMenuAction, saveSettingsAction, testMailAction } from "./actions";
import { closeBlock } from "@/lib/reserveRules";
import { ledgerTotals } from "@/lib/repo/reserve";
import { leaveCloseBlock } from "@/lib/repo/leave";
import { pool } from "@/lib/db";
import { won } from "@/lib/money";
import { DateInput } from "@/components/DateInput";
import { ActionForm } from "@/components/ActionForm";
import { logError } from "@/lib/log";
import { LogoPicker } from "@/components/LogoPicker";
import { logoOf } from "@/lib/siteLogo";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "시스템 설정" };

/** 저장하는 묶음(이름은 settingsRules 한 곳)과, 누르면 바로 바뀌는 메뉴 열기·닫기 */
const SECTIONS: (readonly [id: string, name: string])[] = [...Object.entries(SECTION_NAME), ["reserve", "리저브 메뉴"], ["leave", "연차 메뉴"]];

const MAIL_STATUS: Record<string, string> = { sent: "발송", failed: "실패", skipped: "미발송" };

export default async function SettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireAdminTeam();
  const q = sp(await searchParams);
  const st = await readSettingsNow();
  const thisYear = kstYear();
  const [years, counts, mailLog, after, reserveT, leaveBlock] = await Promise.all([
    projectYears(thisYear),
    memberCountBySubteam(),
    // 읽지 못하면 「보낸 메일 없음」과 구분해 화면에 알린다(빈 목록으로 보이지 않게)
    recentMailLog(8).catch((e): null => {
      logError("settings", "메일 기록을 읽지 못함", e);
      return null;
    }),
    cutoverDone(),
    ledgerTotals(),
    leaveCloseBlock(pool()),
  ]);
  const reserveBlock = closeBlock(reserveT, after);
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
  const Save = ({ of }: { of: SettingsSection }) => (
    <div className="full inline">
      <button className="btn primary" type="submit">{sectionSave(of)}</button>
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
      <JumpPick label="설정 묶음" list={SECTIONS} />
      <nav className="inline wrap-row mb10 pc-only" aria-label="설정 묶음">
        {SECTIONS.map(([id, label]) => <a key={id} className="btn small" href={`#${id}`}>{label}</a>)}
      </nav>

      <Section id="notice">
        <ActionForm ver={settingsVer(st, SECTION_KEYS.notice)} action={saveSettingsAction} className="form">
          <input type="hidden" name="section" value="notice" />
          <label className="label" htmlFor="st-notice">공지</label>
          <span>
            <textarea id="st-notice" name="notice" rows={3} maxLength={300} defaultValue={st.notice} placeholder="예: 이번 달 마감은 25일입니다." />
            <br />
            <small className="muted">모든 화면 맨 위에 표시됩니다.</small>
          </span>
          <label className="label" htmlFor="st-noticeUntil">공지 종료일</label>
          <span>
            <DateInput id="st-noticeUntil" name="noticeUntil" defaultValue={st.noticeUntil} min={DATE_RANGE.min} max={DATE_RANGE.max} />
            <small className="muted"> 비워 두면 계속 표시됩니다.</small>
            {st.notice && st.noticeUntil && st.noticeUntil < kstTodayIso() && <small className="chip warn"> 종료일이 지나 현재는 표시되지 않습니다.</small>}
          </span>
          <Save of="notice" />
        </ActionForm>
      </Section>

      <Section id="years">
        <ActionForm ver={settingsVer(st, SECTION_KEYS.years)} action={saveSettingsAction} className="form">
          <input type="hidden" name="section" value="years" />
          <label className="label" htmlFor="st-yearFrom">목록 연도 칸 첫 해</label>
          <span>
            <input id="st-yearFrom" name="yearFrom" data-together="years" type="number" min={YEAR_MIN} max={YEAR_MAX} defaultValue={st.yearFrom ?? ""} placeholder="자동" className="w110" />
          </span>
          <label className="label" htmlFor="st-yearTo">목록 연도 칸 마지막 해</label>
          <span>
            <input id="st-yearTo" name="yearTo" data-together="years" type="number" min={YEAR_MIN} max={YEAR_MAX} defaultValue={st.yearTo ?? ""} placeholder="자동" className="w110" />
          </span>
          <span className="label">지금 연도 칸</span>
          <span>{years.join(" · ")} ({years.length}개)</span>
          <Save of="years" />
        </ActionForm>
      </Section>

      <Section id="teams">
        <ActionForm ver={settingsVer(st, SECTION_KEYS.teams)} action={saveSettingsAction} className="form">
          <input type="hidden" name="section" value="teams" />
          <label className="label" htmlFor="st-teams"><FieldName req>{PLAN_TEAM} 팀</FieldName></label>
          <span>
            <textarea id="st-teams" name="teams" rows={Math.max(5, st.teams.length + 1)} defaultValue={st.teams.join("\n")} required />
            <br />
            <small className="muted">한 줄에 한 팀씩 입력합니다.</small>
          </span>
          <span className="label">팀별 직원 수</span>
          <span>
            {[...st.teams, ...MGMT_SUBTEAMS].map((t) => `${t} ${counts.get(nameKey(t)) ?? 0}명`).join(" · ")}
            <br />
            <small className="muted">팀 이름은 아래 「팀 이름 바꾸기」에서 바꿉니다.</small>
          </span>
          <Save of="teams" />
        </ActionForm>
        {after ? (
          <ActionForm action={renameTeamAction} className="form mt12">
            <label className="label" htmlFor="st-team-from"><FieldName req>팀 이름 바꾸기</FieldName></label>
            <span className="inline">
              <select id="st-team-from" name="from" required defaultValue="" aria-label="이름을 바꿀 팀">
                <option value="" disabled>팀 선택</option>
                {st.teams.map((t) => <option key={t}>{t}</option>)}
              </select>
              <input name="to" maxLength={20} required placeholder="새 팀 이름" aria-label="새 팀 이름" />
              <ConfirmButton className="btn" message="이 팀의 직원·프로젝트·법인카드·캘린더 일정과 페이먼트의 결재 팀에 저장된 팀 이름이 모두 새 이름으로 바뀝니다. 바꾸시겠습니까?">이름 바꾸기</ConfirmButton>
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
            <small className="muted">바꾼 식은 그 뒤에 저장하는 페이먼트부터 적용됩니다.</small>
            <details className="taxrules-help muted">
              <summary>식 예시</summary>
              「세액 가산」「세액 차감」은 식이 세액이고, 「지급 금액 계산식」은 식의 결과가 지급 금액입니다. 예: <code>공급가 * 0.967</code> (사업소득 3.3% 공제)<br />
              · 식에 사용할 수 있는 항목: <code>공급가</code>, 숫자, <code>+ - * /</code>, 괄호, <code>10%</code>, <code>반올림( )</code> <code>올림( )</code> <code>버림( )</code> <code>절사10( )</code>(10원 미만 버림) <code>절사100( )</code> <code>절사1000( )</code>
            </details>
          </div>
          <label className="label" htmlFor="st-payDateReasons">지급희망일 사유</label>
          <span>
            <textarea id="st-payDateReasons" name="payDateReasons" rows={Math.max(4, st.payDateReasons.length + 1)} defaultValue={st.payDateReasons.join("\n")} />
            <br />
            <small className="muted">한 줄에 하나씩 입력합니다.</small>
          </span>
          <label className="label" htmlFor="st-rejectReasons">페이먼트 반려 사유</label>
          <span>
            <textarea id="st-rejectReasons" name="rejectReasons" rows={Math.max(4, st.rejectReasons.length + 1)} defaultValue={st.rejectReasons.join("\n")} />
            <br />
            <small className="muted">한 줄에 하나씩 입력합니다.</small>
          </span>
          <label className="label" htmlFor="st-projectRejectReasons">프로젝트 반려 사유</label>
          <span>
            <textarea id="st-projectRejectReasons" name="projectRejectReasons" rows={Math.max(4, st.projectRejectReasons.length + 1)} defaultValue={st.projectRejectReasons.join("\n")} />
            <br />
            <small className="muted">한 줄에 하나씩 입력합니다.</small>
          </span>
          <label className="label" htmlFor="st-poReasons">PO 없음 사유</label>
          <span>
            <textarea id="st-poReasons" name="poReasons" rows={Math.max(4, st.poReasons.length + 1)} defaultValue={st.poReasons.join("\n")} />
            <br />
            <small className="muted">한 줄에 하나씩 입력합니다.</small>
          </span>
          <Save of="payment" />
        </ActionForm>
      </Section>

      <Section id="mail">
        <p className={smtp ? "muted" : "error"} style={{ marginTop: 0 }}>
          {smtp
            ? `지금 상태: 메일 서버 ${smtp.host}:${smtp.port} (${smtp.source}에서 읽음), 발신 주소 ${smtp.from || "없음"}${st.mailOn ? "" : " · 발송은 꺼져 있음"}`
            : "지금 상태: 메일 서버가 정해지지 않아 메일이 발송되지 않습니다. 아래 칸을 채우고 저장한 뒤 시험 발송으로 확인해 주세요."}
        </p>
        <ActionForm ver={settingsVer(st, SECTION_KEYS.mail)} action={saveSettingsAction} className="form">
          <input type="hidden" name="section" value="mail" />
          <label className="label" htmlFor="st-mailOn">메일 발송</label>
          <span>
            <select id="st-mailOn" name="mailOn" defaultValue={st.mailOn ? "Y" : "N"}>
              <option value="Y">켜기 (페이먼트 반려, 연차 사용촉진 문서)</option>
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
            <small className="muted">{isMailPort(st.smtpPort) ? "" : ` 저장된 포트 ${st.smtpPort}은 사용할 수 없어 587로 표시합니다. 저장해야 바뀝니다.`}</small>
          </span>
          <label className="label" htmlFor="st-smtpUser">메일 계정</label>
          <input id="st-smtpUser" name="smtpUser" data-together="smtp" defaultValue={st.smtpUser} maxLength={200} placeholder="메일 서버에 로그인하는 계정" autoComplete="off" />
          <label className="label" htmlFor="st-pass">메일 비밀번호</label>
          <span>
            <input id="st-pass" name="pass" type="password" maxLength={200} autoComplete="new-password" placeholder={st.smtpPass ? "저장돼 있음 · 바꿀 때만 입력" : "미등록"} />
            {st.smtpPass && <label className="inline" style={{ display: "inline-flex", marginLeft: 8 }}><input type="checkbox" name="passClear" value="Y" /> 저장된 비밀번호 삭제</label>}
            <br />
            <small className="muted">Gmail·네이버웍스는 「앱 비밀번호」를 사용합니다.</small>
          </span>
          <label className="label" htmlFor="st-mailFrom">발신 주소</label>
          <input id="st-mailFrom" name="mailFrom" type="email" pattern="[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+" title="예: hong@plant8.co.kr" defaultValue={st.mailFrom} maxLength={200} placeholder="비워 두면 메일 계정과 같음" />
          <label className="label" htmlFor="st-mailPrefix">제목 머리말</label>
          <span>
            <input id="st-mailPrefix" name="mailPrefix" defaultValue={st.mailPrefix} maxLength={50} placeholder={`[${st.siteName} 인트라넷]`} />
          </span>
          <label className="label" htmlFor="st-siteUrl">인트라넷 주소</label>
          <span>
            <input id="st-siteUrl" name="siteUrl" defaultValue={st.siteUrl} maxLength={200} placeholder="https://..." style={{ width: "min(420px, 100%)" }} />
            <br />
            <small className="muted">메일의 「바로가기」 링크에 사용합니다.</small>
          </span>
          <Save of="mail" />
        </ActionForm>
        <ActionForm action={testMailAction} data-nodirty="" className="form" style={{ marginTop: 12 }}>
          <label className="label" htmlFor="st-to"><FieldName req>시험 발송</FieldName></label>
          <span className="inline">
            <input id="st-to" name="to" type="email" pattern="[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+" title="예: hong@plant8.co.kr" defaultValue={me.neo_mail ?? ""} required maxLength={200} placeholder="수신 메일 주소" />
            <button className="btn" type="submit" disabled={!smtp}>시험 메일 보내기</button>
            <small className="muted">저장된 설정으로 발송합니다.</small>
          </span>
        </ActionForm>
        {mailLog === null && <p className="flash error" style={{ marginTop: 12 }}>메일 발송 기록을 읽지 못했습니다. 잠시 뒤 다시 열어 보고, 계속되면 현재 시각을 시스템 담당에게 전달해 주세요.</p>}
        {mailLog && mailLog.length > 0 && (
          <details style={{ marginTop: 12 }} open={mailLog[0].status === "failed"}>
            <summary>최근 메일 발송 기록 {mailLog.length}건</summary>
            <div className="tbl-wrap">
              <table>
                <thead><tr><th>일시</th><th>수신자</th><th className="l">제목</th><th>결과</th><th className="l">실패 원인</th></tr></thead>
                <tbody>
                  {mailLog.map((l, i) => (
                    <tr key={i}>
                      <td>{showStamp(l.created_at)}</td>
                      <td>{l.to_addr || <span className="muted">없음</span>}</td>
                      <td className="wrap">{l.subject}</td>
                      <td>{l.error?.startsWith(MAIL_UNSURE) ? <span className="chip warn">확인 안 됨</span> : <span className={`chip ${l.status === "sent" ? "ok" : l.status === "failed" ? "bad" : "warn"}`}>{MAIL_STATUS[l.status] ?? l.status}</span>}</td>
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
          <label className="label" htmlFor="st-sessionHours"><FieldName req>로그인 유지 시간</FieldName></label>
          <span>
            <input id="st-sessionHours" name="sessionHours" type="number" min={1} max={720} defaultValue={st.sessionHours} required className="w110" /> 시간
            <small className="muted"> 로그인한 뒤 이 시간이 지나면 다시 로그인해야 합니다. (기본 24시간, 예전 인트라넷과 같음) 바꾼 값은 다음 로그인부터 적용됩니다.</small>
          </span>
          <label className="label" htmlFor="st-passMin"><FieldName req>비밀번호 최소 글자 수</FieldName></label>
          <span>
            <input id="st-passMin" name="passMin" type="number" min={4} max={32} defaultValue={st.passMin} required className="w110" /> 자
            <small className="muted"> 새로 설정하거나 변경하는 비밀번호에만 적용됩니다. 현재 사용하는 비밀번호는 그대로 사용할 수 있습니다.</small>
          </span>
          <Save of="login" />
        </ActionForm>
      </Section>

      <Section id="logo">
        <ActionForm ver={settingsVer(st, SECTION_KEYS.logo)} action={saveSettingsAction} className="form">
          <input type="hidden" name="section" value="logo" />
          <LogoPicker logo={logoOf(st)} />
          <Save of="logo" />
        </ActionForm>
        {st.logo && (
          <ActionForm ver={settingsVer(st, SECTION_KEYS.logo)} action={saveSettingsAction} className="mt12">
            <input type="hidden" name="section" value="logo" />
            <ConfirmButton className="btn" name="reset" value="Y" message="업로드한 로고를 삭제하고 기본 로고로 되돌리시겠습니까?">기본 로고로 되돌리기</ConfirmButton>
          </ActionForm>
        )}
      </Section>

      <Section id="screen">
        <ActionForm ver={settingsVer(st, SECTION_KEYS.screen)} action={saveSettingsAction} className="form">
          <input type="hidden" name="section" value="screen" />
          <label className="label" htmlFor="st-siteName"><FieldName req>화면 이름</FieldName></label>
          <span>
            <input id="st-siteName" name="siteName" defaultValue={st.siteName} required maxLength={20} />
            <small className="muted"> 브라우저 탭과 인쇄물 맨 아래에 표시되는 이름</small>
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
              <label key={k} className="inline"><FieldName req>{label}</FieldName> <input name={k} type="number" min={5} max={200} defaultValue={v} required className="w80" /></label>
            ))}
          </span>
          <Save of="screen" />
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

      <Section id="leave">
        <p>지금 <b>{st.leaveOn ? "열림" : "닫힘"}</b></p>
        <p className="row-actions"><Link className="btn" href="/leave/members">직원별 연차</Link></p>
        <ActionForm action={leaveMenuAction} className="form">
          <input type="hidden" name="on" value={st.leaveOn ? "N" : "Y"} />
          {st.leaveOn
            ? leaveBlock
              ? <><button className="btn" type="submit" disabled>메뉴 닫기</button><small className="muted full">{leaveBlock}</small></>
              : <ConfirmButton className="btn" message={"연차 메뉴를 닫으시겠습니까?\n왼쪽 메뉴와 연차 화면, 결재 대기와 캘린더의 연차 표시가 모두 숨겨집니다. 입력해 둔 내역은 그대로 유지됩니다."}>메뉴 닫기</ConfirmButton>
            : <button className="btn primary" type="submit">메뉴 열기</button>}
        </ActionForm>
      </Section>
    </>
  );
}
