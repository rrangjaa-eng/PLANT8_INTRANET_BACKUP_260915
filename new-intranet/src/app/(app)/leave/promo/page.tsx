import Link from "next/link";
import { ActionForm } from "@/components/ActionForm";
import { CalDialog } from "@/components/CalDialog";
import { ConfirmButton } from "@/components/Confirm";
import { DateInput } from "@/components/DateInput";
import { Flash } from "@/components/Flash";
import { PaperPrint, PaperSheet, type PaperData } from "@/components/LeavePaper";
import { LinkWait } from "@/components/LinkWait";
import { PrintButton, PrintUnsaved } from "@/components/PrintButton";
import { kstTodayIso, yearOfDate } from "@/lib/dates";
import { snapshot } from "@/lib/db";
import { idOf, sp } from "@/lib/form";
import { daysText } from "@/lib/leaveRules";
import { daysLeft, inWindow, setName, spansOf, type PromoStep, type PromoWindow } from "@/lib/leavePromo";
import { dotDate, periodText } from "@/lib/leaveText";
import { personName } from "@/lib/personName";
import { ceoName, companyRule, gotDate, paperPage, paperVer, paperYears, promoBoard, rowKey, sentPapers, type PromoRow, type PromoSide, type SentPaper } from "@/lib/repo/leavePromo";
import { requireAdminTeam } from "@/lib/session";
import { getSettings } from "@/lib/settings";
import { verJoin } from "@/lib/ver";
import { logoOf } from "@/lib/siteLogo";
import { LeaveClosed, LeaveTabs } from "../parts";
import { PlanRows } from "../PlanRows";
import { paperData } from "../papers/paperData";
import { checkPlanAction, givePaperAction, remailPaper, saveCompanyDaysAction, sendPaperAction } from "./actions";
import { PickAll, SendButton } from "./SendBar";

const AT = "/leave/promo";
const md = (iso: string) => dotDate(iso).slice(5), to = (q: Record<string, string>) => `${AT}?${new URLSearchParams(q)}`;
const NAME = { 1: "1차 촉구서", 2: "2차 통보서" } as const;
const MAIL_BAD: Record<string, string> = { failed: "메일 실패", unknown: "메일 확인 안 됨", noaddr: "메일 주소 없음", nosmtp: "메일 설정 없음", off: "메일 안 보냄", "": "메일 확인 안 됨" };

function When({ w, on, today }: { w: PromoWindow; on: boolean; today: string }) {
  const text = `${yearOfDate(w.from) === yearOfDate(today) ? md(w.from) : dotDate(w.from)} ~ ${md(w.by)}`;
  return <span className={on ? "chip info" : "muted"}>{text}{on && ` · ${daysLeft(w, today) ? `${daysLeft(w, today)}일 남음` : "오늘까지"}`}</span>;
}
const planText = (n: number, und: number) => (n ? (und ? `일부 제출 · ${daysText(n)}` : `제출함 · ${daysText(n)}`) : "제출 안 함");

/** 1차·2차 상자. 보낼 직원이 없으면 기간과 눌리지 않는 단추만 보인다 */
function Side({ step, side, today }: { step: PromoStep; side: PromoSide; today: string }) {
  const { rows, window: w, missed } = side, ready = rows.filter((r) => r.ready).length;
  return (
    <div className="panel lp-side">
      <ActionForm action={sendPaperAction} ver={verJoin(rows.map((r) => `${rowKey(r)}|${r.seen}`))}>
        <input type="hidden" name="step" value={step} />
        <div className="lp-bar"><h2>{NAME[step]}</h2><When w={w} on={rows.length > 0 && inWindow(w, today)} today={today} /><SendButton step={step} n={ready} /></div>
        {rows.length > 0 && (
          <div className="tbl-wrap m-cards">
            <table>
              <thead><tr>
                <th className="lp-pick"><PickAll off={!ready} /></th><th className="l">이름</th><th className="l">팀</th>
                {step === 1 ? <><th className="l">대상 연차</th><th>사용하지 않은 연차</th></> : <><th className="l">사용계획서</th><th>정하지 않은 연차</th><th className="l">회사가 정한 날짜</th></>}<th />
              </tr></thead>
              <tbody>
                {rows.map((r) => {
                  const k = rowKey(r), n = r.first?.days.reduce((s, d) => s + d.q, 0) ?? 0;
                  return (
                    <tr key={k}>
                      <td><input type="checkbox" name="pick" value={`${k}|${r.seen}`} defaultChecked={r.ready} disabled={!r.ready} aria-label={`${r.name} 선택`} /></td>
                      <td className="l m-title">{r.name}</td><td className="l" data-l="팀">{r.team}</td>
                      {step === 1 ? <td className="l" data-l="대상 연차">{setName(r.grp)}{r.window.to !== w.to && <span className="muted"> ~{md(r.window.by)}</span>}</td>
                        : <td className="l" data-l="사용계획서"><span className={n ? undefined : "chip danger"}>{planText(n, r.q)}</span>{r.window.to !== w.to && <span className="muted"> ~{md(r.window.by)}</span>}</td>}
                      <td className="num" data-l={step === 1 ? "사용하지 않은 연차" : "정하지 않은 연차"}>{daysText(r.q)}</td>
                      {step === 2 && <td className="l" data-l="회사가 정한 날짜">{r.ready ? <Link href={to({ days: k })} scroll={false}>{spansOf(r.picked).map((s) => periodText(s.from, s.to)).join(", ")}</Link> : <Link className="btn small" href={to({ days: k })} scroll={false}>날짜 선택<LinkWait /></Link>}</td>}
                      <td>{r.ready ? <Link className="btn small" href={to({ look: `${step}|${k}` })} scroll={false}>미리 보기<LinkWait /></Link> : <button type="button" className="btn small" disabled>미리 보기</button>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </ActionForm>
      {missed.length > 0 && <p className="lp-missed">{step}차 기한이 지난 직원: {missed.map((r) => `${r.name}(${md(r.window.by)})`).join(", ")}</p>}
    </div>
  );
}

function Got({ p }: { p: SentPaper }) {
  if (p.read_at) return <span className="chip yes">{md(p.read_at.slice(0, 10))} {p.read_at.slice(11)}</span>;
  return p.given_date ? <span className="chip yes">{md(p.given_date)} 종이 서명</span> : <span className="chip danger">미확인</span>;
}
function Plan({ p }: { p: SentPaper }) {
  if (p.step === 2) return <>-</>;
  if (!p.planQ) return p.reply && p.next === "제출 대기" ? <span className="chip info">{md(p.reply)}까지</span> : gotDate(p) ? <span className="chip danger">제출 안 함</span> : <>-</>;
  return <><span className={p.undecided ? undefined : "chip yes"}>{planText(p.planQ, p.undecided)}</span>{p.missed > 0 && <span className="chip danger"> 미사용 {daysText(p.missed)}</span>}</>;
}

function preview(r: PromoRow, step: PromoStep, today: string, ceo: string): PaperData {
  return { step, doc_year: null, doc_no: null, date: today, name: r.name, team: r.team, hire_date: r.hire_date, expires: r.expires, grp: r.grp, granted_q: r.granted, used_q: r.granted - r.left, q: r.q, ceo_name: ceo,
    first_date: r.first?.sent_at?.slice(0, 10) ?? null, days: r.picked, got: null };
}

/** 사용촉진(관리팀): 보낼 때가 된 직원에게 1차·2차를 보내고, 받은 확인과 사용계획서를 본다 */
export default async function LeavePromo({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const me = await requireAdminTeam(), st = await getSettings();
  if (!st.leaveOn) return <LeaveClosed me={me} />;
  const q = sp(await searchParams), today = kstTodayIso(), view = idOf(q.view);
  const { board, years, year, sent, ceo, open, rule, row } = await snapshot(async (c) => {
    const board = await promoBoard(c, today), years = await paperYears(c), year = years.includes(idOf(q.year)) ? idOf(q.year) : (years[0] ?? yearOfDate(today)!);
    const [step, ...rest] = (q.look ?? "").split("|"), key = q.days || rest.join("|"), row = (step === "1" ? board.first : board.second).rows.find((r) => rowKey(r) === key);
    return { board, years, year, row, sent: await sentPapers(year, c, today), ceo: await ceoName(c), open: view ? await paperPage(view, c, today) : null, rule: q.days && row ? await companyRule(row, board.off, c, today) : null };
  });
  const stamp = { site: st.siteName, logo: logoOf(st), printed: { at: Date.now(), by: personName(me.neo_name, me.neo_id) } }, off = new Set(board.off);
  const count = board.first.rows.length + board.second.rows.length, step: PromoStep = q.look?.startsWith("1") ? 1 : 2, look = q.look && row?.ready ? preview(row, step, today, ceo) : null;
  const home = years[0] === year || !years.length ? AT : to({ year: String(year) }), win = !!(open || (q.days && rule && row));
  const shown = open ? { p: paperData(open.paper), kind: q.doc === "plan" && open.paper.step === 1 && open.paper.plan_at ? "plan" as const : "paper" as const, off: open.off, stamp } : null;
  const flash = <Flash q={q} />;
  return (
    <div className="report has-print lp-page">
      <div className="head"><h1>연차</h1></div>
      <LeaveTabs me={me} at={AT} promo={count} />
      {!win && flash}
      <Side step={1} side={board.first} today={today} />
      <Side step={2} side={board.second} today={today} />
      <div className="lp-bar"><h2>보낸 문서</h2>{years.length > 1 && years.map((y) => <Link key={y} className="btn small" href={to({ year: String(y) })} aria-current={y === year ? "true" : undefined}>{y}<LinkWait /></Link>)}</div>
      <div className="tbl-wrap m-cards">
        <table>
          <thead><tr><th className="l">이름</th><th className="l">팀</th><th className="l">문서</th><th className="l">보낸 날</th><th className="l">받은 확인</th><th className="l">사용계획서</th><th className="l">다음 할 일</th><th /></tr></thead>
          <tbody>
            {sent.map((p) => (
              <tr key={p.id}>
                <td className="l m-title">{p.name}</td><td className="l" data-l="팀">{p.team}</td><td className="l" data-l="문서">{NAME[p.step]}{p.grp !== "정기" && " (매월 1일분)"}</td>
                <td className="l" data-l="보낸 날">{dotDate(p.sent_at!.slice(0, 10))}{p.mail !== "sent" && <span className={`chip ${p.mail === "off" ? "no" : "danger"}`}> {MAIL_BAD[p.mail]}</span>}</td>
                <td className="l" data-l="받은 확인"><Got p={p} /></td><td className="l" data-l="사용계획서"><Plan p={p} /></td><td className="l" data-l="다음 할 일">{p.next || <span className="muted">없음</span>}</td>
                <td><Link className="btn small" href={to({ year: String(year), view: String(p.id) })} scroll={false}>보기<LinkWait /></Link></td>
              </tr>
            ))}
            {!sent.length && <tr><td colSpan={8} className="muted">보낸 문서가 없습니다.</td></tr>}
          </tbody>
        </table>
      </div>
      {q.days && rule && row && (
        <CalDialog title={`${row.name} · 회사가 정한 날짜`}>
          {flash}
          <ActionForm action={saveCompanyDaysAction} ver={row.seen}>
            <input type="hidden" name="_pick" value={`${rowKey(row)}|${row.seen}`} />
            <PlanRows rule={rule} spans={spansOf(row.picked, off)} />
            <div className="actions"><Link className="btn" data-close href={home} scroll={false}>닫기</Link><button className="btn primary">저장</button></div>
          </ActionForm>
        </CalDialog>
      )}
      {look && (
        <CalDialog title={`${look.name} · ${NAME[step]}`}>
          <div className="lp-do"><Link className="btn" data-close href={home} scroll={false}>닫기</Link></div>
          <div className="lp-desk"><PaperSheet p={look} kind="paper" off={off} stamp={stamp} /></div>
        </CalDialog>
      )}
      {open && shown && <Look p={open.paper} shown={shown} home={home} year={year} flash={flash} today={today} />}
      {shown && <PaperPrint {...shown} />}
      <PrintUnsaved />
    </div>
  );
}

/** 「보기」 창: 왼쪽에 1차·사용계획서·2차, 오른쪽에 고른 문서와 할 일 */
function Look({ p, shown, home, year, flash, today }: { p: SentPaper; shown: Parameters<typeof PaperSheet>[0]; home: string; year: number; flash: React.ReactNode; today: string }) {
  const one = p.step === 1 ? p : p.other, two = p.step === 2 ? p : p.other?.sent_at ? p.other : null, plan = shown.kind === "plan", ver = paperVer(p);
  const here = (id: number, doc?: string) => to({ year: String(year), view: String(id), ...(doc ? { doc } : {}) }), back = here(p.id, plan ? "plan" : undefined);
  const got = (x: NonNullable<typeof one>) => { const g = gotDate(x); return `${md(x.sent_at!.slice(0, 10))} 발송 · ${g ? `${md(g)} 받음` : "미확인"}`; };
  const item = (label: string, sub: string, href: string | null, on: boolean) => href ? <Link href={href} aria-current={on ? "true" : undefined} scroll={false}><b>{label}</b><span>{sub}</span></Link> : <span className="muted"><b>{label}</b><span>{sub}</span></span>;
  return (
    <CalDialog title={`${p.name} · 사용촉진 문서`}>
      {flash}
      <div className="lp-view">
        <nav aria-label="문서">
          {one && item(NAME[1], got(one), here(one.id), one.id === p.id && !plan)}
          {one && item("연차 사용계획서", one.plan_at ? `${md(one.plan_at.slice(0, 10))} 제출 · ${daysText(one.days.reduce((n, d) => n + d.q, 0))}` : "제출 안 함", one.plan_at ? here(one.id, "plan") : null, plan)}
          {item(NAME[2], two ? got(two) : p.next === "2차 발송" ? "보내기 전" : "보낼 것 없음", two && here(two.id), two?.id === p.id)}
        </nav>
        <div>
          <div className="lp-do">
            {!plan && !["sent", "off"].includes(p.mail) && <ActionForm action={remailPaper}><input type="hidden" name="id" value={p.id} /><input type="hidden" name="back" value={back} /><ConfirmButton className="btn" message={`${p.name}에게 메일을 다시 보냅니다.`}>메일 다시 보내기</ConfirmButton></ActionForm>}
            {!plan && !p.read_at && (
              <ActionForm action={givePaperAction} ver={ver}>
                <input type="hidden" name="id" value={p.id} /><input type="hidden" name="back" value={back} />
                <label>서명받은 날 <DateInput name="given_date" min={p.sent_at!.slice(0, 10)} max={today} defaultValue={p.given_date ?? ""} required /></label><button className="btn">저장</button>
              </ActionForm>
            )}
            {p.step === 1 && p.given_date && <Link className="btn" href={`/leave/papers/${p.id}?doc=plan`}>계획서 입력<LinkWait /></Link>}
            <PrintButton label="출력" />
            {plan && (p.check_at ? <button type="button" className="btn" disabled>확인함</button>
              : <ActionForm action={checkPlanAction} ver={ver}><input type="hidden" name="id" value={p.id} /><input type="hidden" name="back" value={back} /><button className="btn primary">확인</button></ActionForm>)}
            <Link className="btn" data-close href={home} scroll={false}>닫기</Link>
          </div>
          <div className="lp-desk"><PaperSheet {...shown} /></div>
        </div>
      </div>
    </CalDialog>
  );
}
