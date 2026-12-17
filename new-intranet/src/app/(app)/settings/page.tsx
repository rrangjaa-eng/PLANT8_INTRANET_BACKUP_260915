import Link from "next/link";
import { requireAdminTeam } from "@/lib/session";
import { sp } from "@/lib/form";
import { nowKst } from "@/lib/db";
import { showStamp, YEAR_MAX, YEAR_MIN } from "@/lib/dates";
import { getSettings } from "@/lib/settings";
import { smtpConfig } from "@/lib/mail";
import { isMailPort, MAIL_PORTS } from "@/lib/settingsRules";
import { MGMT_SUBTEAMS, PLAN_TEAM } from "@/lib/roles";
import { memberCountBySubteam, roleHolderName } from "@/lib/repo/members";
import { projectYears } from "@/lib/repo/projects";
import { recentMailLog } from "@/lib/repo/payments";
import { Flash } from "@/components/Flash";
import { REASON_ETC } from "@/lib/reasons";
import { TaxRulesEditor } from "@/components/TaxRulesEditor";
import { ScrollTo } from "@/components/ScrollTo";
import { ConfirmButton } from "@/components/Confirm";
import { renameTeamAction, saveSettingsAction, testMailAction } from "./actions";
import { ActionForm } from "@/components/ActionForm";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "시스템 설정" };

const SECTIONS = [
  ["years", "목록 년도"],
  ["teams", "팀 목록"],
  ["payment", "페이먼트"],
  ["mail", "반려 메일"],
  ["login", "로그인·비밀번호"],
  ["screen", "화면"],
] as const;

const MAIL_STATUS: Record<string, string> = { sent: "보냄", failed: "실패", skipped: "안 보냄" };

export default async function SettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireAdminTeam();
  const q = sp(await searchParams);
  const st = await getSettings();
  const kst = nowKst();
  const thisYear = Number(kst.slice(0, 4));
  const [years, counts, adminName, ceoName, mailLog] = await Promise.all([
    projectYears(thisYear),
    memberCountBySubteam(),
    roleHolderName("admin"),
    roleHolderName("ceo"),
    // 읽지 못하면 「보낸 메일 없음」과 구분해 화면에 알린다(빈 목록으로 보이지 않게, 2026-12-17 G6-05)
    recentMailLog(8).catch((e): null => {
      console.error("[settings] 메일 기록을 읽지 못함", e);
      return null;
    }),
  ]);
  const smtp = smtpConfig(st);
  const inSec = (id: string) => q.sec === id;
  const known = SECTIONS.some(([id]) => id === q.sec);
  // 완료·오류 문구는 저장한 묶음 바로 위에 보여 준다 (긴 화면에서 찾아 올라가지 않게)
  const flashAt = (id: string) => (inSec(id) ? <Flash q={q} /> : null);
  const Section = ({ id, children }: { id: string; children: React.ReactNode }) => (
    <section className="panel anchor" id={id}>
      <h2>{SECTIONS.find(([k]) => k === id)?.[1]}</h2>
      {flashAt(id)}
      {children}
    </section>
  );
  const Save = () => (
    <div className="full inline">
      <button className="btn primary" type="submit">이 묶음 저장</button>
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
        관리팀만 볼 수 있는 화면입니다. 묶음마다 따로 저장하며, 저장하면 바로 적용됩니다. 누가 무엇을 바꿨는지는 「변경 기록」에 남습니다.
      </p>
      <nav className="inline wrap-row mb10" aria-label="설정 묶음">
        {SECTIONS.map(([id, label]) => <a key={id} className="btn small" href={`#${id}`}>{label}</a>)}
      </nav>

      <Section id="years">
        <ActionForm action={saveSettingsAction} className="form">
          <input type="hidden" name="section" value="years" />
          <label className="label" htmlFor="st-yearFrom">목록 년도 칸 첫 해</label>
          <span>
            <input id="st-yearFrom" name="yearFrom" type="number" min={YEAR_MIN} max={YEAR_MAX} defaultValue={st.yearFrom ?? ""} placeholder="자동" className="w110" />
            <small className="muted"> 비워 두면 프로젝트가 있는 해부터 보여 줍니다. (프로젝트가 없는 해는 건너뜁니다)</small>
          </span>
          <label className="label" htmlFor="st-yearTo">목록 년도 칸 마지막 해</label>
          <span>
            <input id="st-yearTo" name="yearTo" type="number" min={YEAR_MIN} max={YEAR_MAX} defaultValue={st.yearTo ?? ""} placeholder="자동" className="w110" />
            <small className="muted"> 비워 두면 해마다 저절로 내년까지 늘어납니다. 그 뒤 해라도 프로젝트가 있으면 늘 나옵니다.</small>
          </span>
          <span className="label">지금 년도 칸</span>
          <span>{years.join(" · ")} ({years.length}개) · 프로젝트·페이먼트 목록, 회계 원장 대조표, 이월 후보에 쓰입니다. 법인카드 목록의 년도 칸은 사용일 기준이고, 사용 내역이 있는 해가 나옵니다.</span>
          <span className="label">프로젝트 번호</span>
          <span className="muted">번호 앞 두 자리는 행사 시작일의 해로 자동으로 정해지고, 한 번 받은 번호는 바꿀 수 없습니다. 여기서 따로 정할 것은 없습니다.</span>
          <Save />
        </ActionForm>
      </Section>

      <Section id="teams">
        <ActionForm action={saveSettingsAction} className="form">
          <input type="hidden" name="section" value="teams" />
          <label className="label" htmlFor="st-teams">{PLAN_TEAM} 팀</label>
          <span>
            <textarea id="st-teams" name="teams" rows={Math.max(5, st.teams.length + 1)} defaultValue={st.teams.join("\n")} className="w260" required />
            <br />
            <small className="muted">한 줄에 한 팀씩 적습니다. 적은 순서대로 고르는 칸에 나옵니다. {MGMT_SUBTEAMS.join("·")}은 고정이라 적지 않습니다.</small>
          </span>
          <span className="label">팀별 직원 수</span>
          <span>
            {[...st.teams, ...MGMT_SUBTEAMS].map((t) => `${t} ${counts.get(t) ?? 0}명`).join(" · ")}
            <br />
            <small className="muted">직원이 남아 있는 팀은 뺄 수 없습니다. 팀 이름을 바꿀 때는 위 칸에서 고치지 말고 아래 「팀 이름 바꾸기」를 써 주세요. 프로젝트 등록의 「담당 팀」 칸에는 직원이 한 명 이상 있는 팀만 나옵니다.</small>
          </span>
          <Save />
        </ActionForm>
        <ActionForm action={renameTeamAction} className="form mt12">
          <label className="label" htmlFor="st-team-from">팀 이름 바꾸기</label>
          <span className="inline">
            <select id="st-team-from" name="from" required defaultValue="" aria-label="이름을 바꿀 팀">
              <option value="" disabled>팀 고르기</option>
              {st.teams.map((t) => <option key={t}>{t}</option>)}
            </select>
            <input name="to" maxLength={20} required placeholder="새 팀 이름" aria-label="새 팀 이름" />
            <ConfirmButton className="btn" message="이 팀의 직원·프로젝트·법인카드에 적힌 팀 이름이 모두 새 이름으로 바뀝니다. 바꾸시겠습니까?">이름 바꾸기</ConfirmButton>
            <small className="muted">그 팀 직원·팀장과 이미 등록된 프로젝트·법인카드의 팀 이름이 함께 바뀌어, 보이는 범위와 팀장 결재가 그대로 이어집니다. 예전 인트라넷에서 자동으로 가져오는 동안에는 그쪽에서 새로 들어오는 자료가 옛 이름으로 들어오니, 팀 이름은 전환을 마친 뒤에 바꾸는 편이 안전합니다.</small>
          </span>
        </ActionForm>
      </Section>

      <Section id="payment">
        <ActionForm action={saveSettingsAction} className="form">
          <input type="hidden" name="section" value="payment" />
          <div className="full">
            <b>세금 구분과 계산식</b>
            {st.taxRulesBroken && <p className="flash error" role="alert">저장된 세금 구분을 읽지 못해 지금은 기본 세율로 계산하고 있습니다({st.taxRulesBroken}). 아래 목록을 확인해 다시 저장해 주세요.</p>}
            <TaxRulesEditor rules={st.taxRules} />
            <small className="muted taxrules-help">
              페이먼트의 「세금」 칸에서 고르는 목록입니다. 공급가(줄의 실행가 합계)에서 지급 금액을 어떻게 낼지 구분마다 정합니다.<br />
              · 「세액을 더하기」「세액을 빼기」는 식이 세액입니다. 예: <code>반올림(공급가 * 10%)</code><br />
              · 「지급 금액을 식으로」는 식이 곧 지급 금액입니다. 예: <code>공급가 * 0.967</code> (사업소득 3.3% 공제), <code>공급가 * 0.78</code> (기타소득 22% 공제)<br />
              · 쓸 수 있는 것: <code>공급가</code>, 숫자, <code>+ - * /</code>, 괄호, <code>10%</code>, <code>반올림( )</code> <code>올림( )</code> <code>버림( )</code> <code>절사10( )</code>(10원 미만 버림) <code>절사100( )</code> <code>절사1000( )</code>. 아무것도 쓰지 않으면 원 미만은 반올림합니다.<br />
              · 식을 바꿔도 이미 저장한 페이먼트의 금액은 바뀌지 않고, 「실행가와 다름」 표시도 바꾸기 전 식으로 봅니다. 바꾼 식은 그 뒤에 저장하는 페이먼트부터 쓰입니다. 페이먼트에서는 계산된 금액을 손으로 고칠 수도 있습니다.<br />
              · 이름을 바꾸면 예전 이름으로 저장된 페이먼트도 같은 구분으로 이어집니다(이름 칸 아래 「예전 이름」). 구분을 지우면 그 이름으로 저장된 페이먼트는 이름 생김새로 짐작해 계산하므로, 쓰인 구분은 지우지 말고 이름만 바꿔 주세요.
            </small>
          </div>
          <label className="label" htmlFor="st-payDateReasons">지급희망일 사유</label>
          <span>
            <textarea id="st-payDateReasons" name="payDateReasons" rows={Math.max(4, st.payDateReasons.length + 1)} defaultValue={st.payDateReasons.join("\n")} className="w260" />
            <br />
            <small className="muted">페이먼트에 지급희망일을 적으면 이 목록에서 사유를 골라야 저장됩니다. 한 줄에 하나씩. 「{REASON_ETC}」은 끝에 늘 들어 있어 적지 않습니다.</small>
          </span>
          <label className="label" htmlFor="st-rejectReasons">반려 사유</label>
          <span>
            <textarea id="st-rejectReasons" name="rejectReasons" rows={Math.max(4, st.rejectReasons.length + 1)} defaultValue={st.rejectReasons.join("\n")} className="w260" />
            <br />
            <small className="muted">페이먼트를 반려할 때 이 목록에서 고릅니다. 한 줄에 하나씩. 「{REASON_ETC}」은 끝에 늘 들어 있습니다. 목록을 바꿔도 이미 남은 사유는 그대로 보입니다.</small>
          </span>
          <label className="label" htmlFor="st-signAdmin">결재란 이름 (관리팀)</label>
          <span>
            <input id="st-signAdmin" name="signAdmin" defaultValue={st.signAdmin} maxLength={45} placeholder={adminName || "관리팀 역할인 직원 없음"} />
            <small className="muted"> 비워 두면 지금 관리팀 역할인 직원 이름({adminName || "없음"})을 씁니다.</small>
          </span>
          <label className="label" htmlFor="st-signCeo">결재란 이름 (대표)</label>
          <span>
            <input id="st-signCeo" name="signCeo" defaultValue={st.signCeo} maxLength={45} placeholder={ceoName || "대표 역할인 직원 없음"} />
            <small className="muted"> 비워 두면 지금 대표 역할인 직원 이름({ceoName || "없음"})을 씁니다.</small>
          </span>
          <p className="full muted m0">
            결재란 이름은 옛 인트라넷에서 승인돼 결재 기록이 없는 페이먼트를 인쇄할 때만 쓰입니다. 한 번 열어 본 페이먼트는 그때의 이름으로 굳어, 뒤에 담당자나 이 이름을 바꿔도 지난 문서는 그대로입니다. 새 시스템에서 승인한 건은 실제 승인한 사람 이름이 들어갑니다.
          </p>
          <Save />
        </ActionForm>
      </Section>

      <Section id="mail">
        <p className={smtp ? "muted" : "error"} style={{ marginTop: 0 }}>
          {smtp
            ? `지금 상태: 메일 서버 ${smtp.host}:${smtp.port} (${smtp.source}에서 읽음), 보내는 주소 ${smtp.from || "없음"}${st.mailOn ? "" : " · 발송은 꺼져 있음"}`
            : "지금 상태: 메일 서버가 정해지지 않아 반려 메일이 나가지 않습니다. 아래 칸을 채우고 저장한 뒤 시험 발송으로 확인해 주세요."}
        </p>
        <ActionForm action={saveSettingsAction} className="form">
          <input type="hidden" name="section" value="mail" />
          <label className="label" htmlFor="st-mailOn">반려 메일 발송</label>
          <span>
            <select id="st-mailOn" name="mailOn" defaultValue={st.mailOn ? "Y" : "N"}>
              <option value="Y">켜기 (반려하면 작성자에게 메일)</option>
              <option value="N">끄기</option>
            </select>
          </span>
          <label className="label" htmlFor="st-smtpHost">메일 서버 주소</label>
          <input id="st-smtpHost" name="smtpHost" defaultValue={st.smtpHost} maxLength={200} placeholder="예: smtp.gmail.com" autoComplete="off" />
          <label className="label" htmlFor="st-smtpPort">포트</label>
          <span>
            <select id="st-smtpPort" name="smtpPort" defaultValue={isMailPort(st.smtpPort) ? String(st.smtpPort) : "587"} style={{ width: 110 }}>
              {MAIL_PORTS.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
            <small className="muted"> 보통 587 (465이면 보안 연결로 자동 전환){isMailPort(st.smtpPort) ? "" : ` · 저장된 포트 ${st.smtpPort}은 쓸 수 없어 587로 보여 줍니다. 저장해야 바뀝니다.`}</small>
          </span>
          <label className="label" htmlFor="st-smtpUser">메일 계정</label>
          <input id="st-smtpUser" name="smtpUser" defaultValue={st.smtpUser} maxLength={200} placeholder="메일 서버에 로그인하는 계정" autoComplete="off" />
          <label className="label" htmlFor="st-pass">메일 비밀번호</label>
          <span>
            <input id="st-pass" name="pass" type="password" maxLength={200} autoComplete="new-password" placeholder={st.smtpPass ? "저장돼 있음 · 바꿀 때만 입력" : "아직 없음"} />
            {st.smtpPass && <label className="inline" style={{ display: "inline-flex", marginLeft: 8 }}><input type="checkbox" name="passClear" value="Y" /> 저장된 비밀번호 지우기</label>}
            <br />
            <small className="muted">저장한 비밀번호는 화면에 다시 보여 주지 않고 변경 기록에도 값이 남지 않습니다. Gmail·네이버웍스는 「앱 비밀번호」를 씁니다.</small>
          </span>
          <label className="label" htmlFor="st-mailFrom">보내는 주소</label>
          <input id="st-mailFrom" name="mailFrom" type="email" defaultValue={st.mailFrom} maxLength={200} placeholder="비워 두면 메일 계정과 같음" />
          <label className="label" htmlFor="st-mailPrefix">제목 머리말</label>
          <span>
            <input id="st-mailPrefix" name="mailPrefix" defaultValue={st.mailPrefix} maxLength={50} placeholder={`[${st.siteName} 인트라넷]`} />
            <small className="muted"> 따로 고쳐 저장하기 전에는 「화면」 묶음의 화면 이름을 따라갑니다.</small>
          </span>
          <label className="label" htmlFor="st-siteUrl">인트라넷 주소</label>
          <span>
            <input id="st-siteUrl" name="siteUrl" defaultValue={st.siteUrl} maxLength={200} placeholder="https://..." style={{ width: "min(420px, 100%)" }} />
            <br />
            <small className="muted">적어 두면 반려 메일 본문에 해당 페이먼트로 가는 링크가 들어갑니다.</small>
          </span>
          <Save />
        </ActionForm>
        <ActionForm action={testMailAction} className="form" style={{ marginTop: 12 }}>
          <label className="label" htmlFor="st-to">시험 발송</label>
          <span className="inline">
            <input id="st-to" name="to" type="email" defaultValue={me.neo_mail ?? ""} required maxLength={200} placeholder="받을 메일 주소" />
            <button className="btn" type="submit">시험 메일 보내기</button>
            <small className="muted">저장된 설정으로 한 통 보냅니다. 위 칸을 바꿨다면 먼저 저장해 주세요.</small>
          </span>
        </ActionForm>
        {mailLog === null && <p className="flash error" style={{ marginTop: 12 }}>메일 발송 기록을 읽지 못했습니다. 잠시 뒤 다시 열어 보고, 계속되면 관리자에게 알려 주세요.</p>}
        {mailLog && mailLog.length > 0 && (
          <details style={{ marginTop: 12 }} open={mailLog[0].status === "failed"}>
            <summary>최근 메일 발송 기록 {mailLog.length}건</summary>
            <div className="tbl-wrap">
              <table>
                <thead><tr><th>일시</th><th>받는 사람</th><th>제목</th><th>결과</th><th>까닭</th></tr></thead>
                <tbody>
                  {mailLog.map((l, i) => (
                    <tr key={i}>
                      <td>{showStamp(l.created_at)}</td>
                      <td>{l.to_addr || <span className="muted">없음</span>}</td>
                      <td>{l.subject}</td>
                      <td><span className={`chip ${l.status === "sent" ? "ok" : l.status === "failed" ? "bad" : "warn"}`}>{MAIL_STATUS[l.status] ?? l.status}</span></td>
                      <td>{l.error ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        )}
      </Section>

      <Section id="login">
        <ActionForm action={saveSettingsAction} className="form">
          <input type="hidden" name="section" value="login" />
          <label className="label" htmlFor="st-sessionHours">로그인 유지 시간</label>
          <span>
            <input id="st-sessionHours" name="sessionHours" type="number" min={1} max={720} defaultValue={st.sessionHours} required className="w110" /> 시간
            <small className="muted"> 로그인한 뒤 이 시간이 지나면 다시 로그인해야 합니다. (기본 24시간, 옛 인트라넷과 같음) 바꾼 값은 다음 로그인부터 적용됩니다.</small>
          </span>
          <label className="label" htmlFor="st-passMin">비밀번호 최소 글자 수</label>
          <span>
            <input id="st-passMin" name="passMin" type="number" min={4} max={32} defaultValue={st.passMin} required className="w110" /> 자
            <small className="muted"> 새로 정하거나 바꾸는 비밀번호에만 적용됩니다. 지금 쓰는 비밀번호는 그대로 쓸 수 있습니다.</small>
          </span>
          <Save />
        </ActionForm>
      </Section>

      <Section id="screen">
        <ActionForm action={saveSettingsAction} className="form">
          <input type="hidden" name="section" value="screen" />
          <label className="label" htmlFor="st-siteName">화면 이름</label>
          <span>
            <input id="st-siteName" name="siteName" defaultValue={st.siteName} required maxLength={20} />
            <small className="muted"> 왼쪽 위 파란 칸과 브라우저 탭에 나오는 이름</small>
          </span>
          <label className="label" htmlFor="st-siteShort">짧은 이름</label>
          <span>
            <input id="st-siteShort" name="siteShort" defaultValue={st.siteShort} required maxLength={4} className="w110" />
            <small className="muted"> 왼쪽 메뉴를 좁혔을 때 파란 칸에 나오는 이름</small>
          </span>
          <span className="label">한 쪽에 보이는 줄 수</span>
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
    </>
  );
}
