import { EventName } from "@/components/EventName";
import { Why } from "@/components/Why";
import type { ReactNode } from "react";
import Link from "next/link";
import { won } from "@/lib/money";
import { qs } from "@/lib/form";
import { sortParams } from "@/lib/sort";
import { yes } from "@/lib/flags";
import { billedTotalOf } from "@/lib/invoices";
import { projectDateLines, showDate } from "@/lib/dates";
import { deptLabel, teamName, type Member } from "@/lib/roles";
import { daysText as leaveDays, kindLabel, LEAVE_KINDS } from "@/lib/leaveRules";
import { dotDate, periodText, spanText } from "@/lib/leaveText";
import type { CalItem } from "@/lib/repo/calendar";
import { noLeaderText, paymentDueEditable, PROJECT_REJECT_LABEL, type PaymentAction, type ProjectAction, type ProjectRejectAction } from "@/lib/rules";
import { PayDueCell, PayLeadCells, PayMoneyCell, PayOpen, PayWishCell, PayWriterCell, RejectedChip } from "@/components/PayCells";
import type { getSettings } from "@/lib/settings";
import { payGap } from "@/lib/payAmount";
import { listCode, shownName } from "@/lib/projectCode";
import { leaderOf } from "@/lib/repo/members";
import type { ProjectRow } from "@/lib/repo/projects";
import { PoNone } from "@/components/PoNone";
import { ProjectApprove } from "@/components/ProjectApprove";
import { SortHead, SortTh, type SortCtx } from "@/components/SortTh";
import { daysText, projectTurnText, turnText } from "@/components/Turn";
import { LeaveApprove } from "@/components/LeaveApprove";
import { PaymentButtons } from "@/components/PaymentButtons";
import { PopLink } from "@/components/Pop";
import { PAY_REQUEST_TONE } from "@/components/btnTone";
import { orDash } from "@/components/Dash";
import { LinkWait } from "@/components/LinkWait";
import { SIGN } from "@/lib/repo/paymentSigns";
import type { PaymentRow } from "@/lib/repo/payments";
import { ListCols } from "@/components/ListCols";
import { ProjectFigureCells } from "@/components/ProjectFigures";
import { stateOf, tintOf } from "./calendar";
import { PRO_KEY, type Inbox, type PayItem, type ProItem } from "./load";

/*
 * 결재 대기의 묶음들. 묶음마다 표 한 벌만 그린다. PC에서는 페이먼트·프로젝트 목록과 같은 표이고,
 * 휴대폰(760px 이하)에서는 목록 화면과 같은 규칙(.m-cards, 칸의 m-*·data-l)으로 같은 표가 카드로 바뀐다.
 * 같은 칸을 두 번 그리지 않으므로 입력값을 서로 베끼는 일이 없다.
 */

export const BACK = "/inbox";
/** 저장·결재 뒤 돌아올 주소: 보던 정렬을 지킨다 */
const backOf = (sc: SortCtx) => BACK + qs(sortParams(sc.sort));

/** 행사일을 프로젝트 목록처럼 시작일·끝일 두 줄로 */
const dateLines = (v: string | null | undefined) => projectDateLines(v).map((d, i) => <span key={i}>{d}</span>);
const codeOf = (name: string | null | undefined) => listCode(name).code;
const writerOf = (box: Inbox, p: ProjectRow) => box.writerName.get(p.writeid ?? "");

type Ctx = { me: Member; st: Awaited<ReturnType<typeof getSettings>>; box: Inbox };
type Sorted = Ctx & { sc: SortCtx };

/** 단추를 단계별로 나눈다: 두 단계를 다 결재할 수 있는 사람의 한 건에는 똑같은 승인·반려가 두 벌이라 어느 단계인지 적어야 한다 */
const STEPS = [["팀장", "leader"], ["관리팀", "admin"], ["대표", "ceo"]] as const;
type StepName = (typeof STEPS)[number][0];
const byStep = <A extends PaymentAction | ProjectAction>(show: readonly A[]) =>
  STEPS.map(([name, key]) => ({ name, acts: show.filter((a) => a.startsWith(key)) })).filter((x) => x.acts.length);
const stepsOf = (rows: readonly (readonly (PaymentAction | ProjectAction)[])[]) => new Set<StepName>(rows.flatMap((show) => byStep(show).map((x) => x.name)));

/** 100건이 넘어 다 못 보일 때: 나머지를 찾을 목록 주소. 해와 상관없이, 기다리는 단계가 하나면 그 단계로 거른다 */
const STEP_FILTER: Record<StepName, string> = { 팀장: "K", 관리팀: "A", 대표: "Y" };
const restHref = (base: string, steps: ReadonlySet<StepName>) => base + qs({ gyear: "all", confirm: steps.size === 1 ? STEP_FILTER[[...steps][0]] : undefined });
/** 묶음 아래 안내: 다 못 보일 때만 전체·보이는 건수와 나머지를 볼 곳(children). oldest: 「오래 기다린 것부터」는 그 차례로 보일 때만 맞는 말이다 */
function Rest({ total, shown, oldest = false, children }: { total: number; shown: number; oldest?: boolean; children: ReactNode }) {
  return total > shown ? <p className="muted">모두 {total}건 가운데 {oldest ? "대기 기간이 긴 순으로 " : ""}{shown}건만 표시됩니다. 나머지는 {children}</p> : null;
}

/** 페이먼트 한 줄: 칸과 부품은 페이먼트 목록과 같다 */
function PayRow({ me, st, box, sc, item: { p, show }, mixed }: Sorted & { item: PayItem; mixed: boolean }) {
  const gap = payGap(st.taxRules, p.tax, p.exec_sum, p.pay_money, p.frozen_pay);
  // 지급예정일 칸은 지급예정일 권한(rules.ts paymentDueEditable)으로 정한다. 관리팀 승인 단추가 있으면 승인과 함께 보내고, 없으면(자기 건 등) 날짜만 따로 저장한다
  return (
    <tr>
      <PayLeadCells p={p} waiting signs={box.signs.get(p.num)} />
      <PayMoneyCell p={p} gap={gap} acc={box.accDiff.get(p.num)} />
      <PayWishCell p={p} why={box.why.get(p.num)} />
      <PayDueCell p={p} editable={paymentDueEditable(me, p)} approveForm={show.includes("adminApprove")} back={backOf(sc)} />
      <PayWriterCell p={p} team />
      <td className="c step m-step m-first" data-l="결재">
        {/* 단계 이름은 표에 서로 다른 단계가 섞여 있을 때만 적는다 (보통은 한 단계뿐이라 칸 머리 「결재」로 충분하다).
            관리팀은 팀장보다 먼저 승인할 수도 있어 팀장이 이미 본 건인지 적는다 (위쪽에 모인 것이 「팀장 승인 완료」) */}
        {byStep(show).map(({ name, acts }) => {
          const note = [mixed ? name : "", acts.includes("adminApprove") ? (yes(p.REQ_MANAGER) ? "팀장 승인 완료" : "팀장 승인 전") : ""].filter(Boolean).join(" · ");
          return (
            <div className="step-set" key={name}>
              {note ? <span className="sub">{note}</span> : null}
              <PaymentButtons me={me} p={p} back={backOf(sc)} reasons={st.rejectReasons} compact only={acts} approveFormId={`adm-${p.num}`} />
              <span className="printonly">{mixed ? "대기" : `${name} 대기`}</span>
            </div>
          );
        })}
      </td>
    </tr>
  );
}

export function PaySection(c: Sorted) {
  const { pays, payCount, paySum } = c.box;
  if (!pays.length) return null;
  const steps = stepsOf(pays.map((x) => x.show));
  const mixed = steps.size > 1;
  const sorted = !!c.sc.sort && !c.sc.sort.key.startsWith(PRO_KEY);
  return (
    <section aria-labelledby="inbox-pay">
      <h2 id="inbox-pay">페이먼트 <span className="count">{payCount}건 · 합계 {won(paySum)}원</span></h2>
      <div className="tbl-wrap m-cards">
        <table className="cols-inpay">
          <ListCols of="inpay" />
          <SortHead ctx={c.sc}>
            <tr><SortTh k="num" ctx={c.sc}>P.NO</SortTh><SortTh k="project" ctx={c.sc} className="l">행사명</SortTh><SortTh k="company" ctx={c.sc} className="co">업체(페이먼트)</SortTh><SortTh k="req" ctx={c.sc}>승인요청</SortTh><SortTh k="pdate" ctx={c.sc}>행사일</SortTh><SortTh k="money" ctx={c.sc} className="n">금액</SortTh><SortTh k="paydate" ctx={c.sc}>지급희망일</SortTh><SortTh k="due" ctx={c.sc}>지급예정일</SortTh><SortTh k="writer" ctx={c.sc}>등록자</SortTh><th className="c">결재</th></tr>
          </SortHead>
          <tbody>{pays.map((item) => <PayRow key={item.p.num} {...c} item={item} mixed={mixed} />)}</tbody>
        </table>
      </div>
      <Rest total={payCount} shown={pays.length} oldest={!sorted}><Link href={restHref("/payments", steps)}>페이먼트 목록</Link>의 「결재 구분」으로 검색해 주세요.</Rest>
    </section>
  );
}

/** 같은 날 일정 한 줄. 「이름 03.02」, 「이름 02.26 ~ 03.02」. 아직 승인되지 않은 연차는 승인된 것과 견줘야 하므로 글로도 적는다 */
const nearText = (i: CalItem) => `${i.title} ${dotDate(i.start).slice(5)}${i.end === i.start ? "" : ` ~ ${dotDate(i.end).slice(5)}`}${i.wait ? ` ${stateOf(i)}` : ""}`;
/** 같은 날 일정은 세 건까지 적고, 더 있으면 눌러서 본다 */
const NEAR_MAX = 3;

/** 연차·휴가: 남은 연차와 같은 날 일정을 보고 결재한다. 사유는 신청자 이름을 눌러 상세에서 본다 */
export function LeaveSection({ st, box, sc }: Omit<Sorted, "me">) {
  const { leaves } = box;
  if (!leaves.length) return null;
  return (
    <section aria-labelledby="inbox-leave">
      <h2 id="inbox-leave">연차·휴가 <span className="count">{leaves.length}건</span></h2>
      <div className="tbl-wrap m-cards">
        <table className="cols-inleave">
          <ListCols of="inleave" />
          <thead><tr><th>신청자</th><th>기간</th><th>구분</th><th className="n">사용 일수</th><th className="n">남은 연차</th><th className="l">같은 날 일정</th><th>다음 결재</th><th className="c">결재</th></tr></thead>
          <tbody>
            {leaves.map(({ r, left, nextLeft, near }) => {
              const next = r.turn === "팀장" && LEAVE_KINDS[r.kind].ceo;
              return (
                <tr key={r.id}>
                  <td className="name-cell m-title"><Link href={`/leave/${r.id}`}>{r.name}</Link></td>
                  <td className="m-full" data-l="기간"><span className="nowrap">{periodText(r.start_date, r.end_date)}</span>{r.start_time && <> <span className="nowrap">{spanText(r.start_time)}</span></>}</td>
                  <td className="nowrap" data-l="구분">{kindLabel(r.kind)}{r.late ? <span className="sub">사후 신청 {dotDate(r.created_at.slice(5, 10))}</span> : null}</td>
                  <td className="n" data-l="사용 일수">{leaveDays(r.q)}</td>
                  <td className="n" data-l="남은 연차">{left === null ? "-" : leaveDays(left)}{nextLeft !== null && <span className="sub">내년 {leaveDays(nextLeft)}</span>}</td>
                  <td className="wrap m-full" data-l="같은 날 일정">
                    {near.slice(0, NEAR_MAX).map((i) => <div key={i.key}><i className={`${tintOf(st.teams, i)} cal-dot`} />{nearText(i)}</div>)}
                    {near.length > NEAR_MAX && <Why className="chip no" text={near.slice(NEAR_MAX).map(nearText).join(", ")}>외 {near.length - NEAR_MAX}건</Why>}
                  </td>
                  <td className="nowrap" data-l="다음 결재">{next ? "대표" : <span className="muted">없음</span>}</td>
                  <td className="c step m-step m-first"><div className="row-actions tight"><LeaveApprove r={r} back={backOf(sc)} /></div><span className="printonly">{r.turn} 대기</span></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** 프로젝트의 승인요청 칸: 요청한 날과 「5일째」. 기록이 없는 옛 건은 「-」 */
const RequestedCell = ({ p }: { p: ProjectRow }) => <td className="nowrap" data-l="승인요청">{orDash(showDate(p.requested_at))}{p.requested_at ? <span className="sub">{daysText(p.requested_at)}</span> : null}</td>;

/** 프로젝트 표 머리글 */

export function ProSection({ st, box, sc }: Sorted) {
  const { pros, proCount } = box;
  if (!pros.length) return null;
  const steps = stepsOf(pros.map((x) => x.acts));
  return (
    <section aria-labelledby="inbox-pro">
      <h2 id="inbox-pro">프로젝트 <span className="count">{proCount}건</span></h2>
      <div className="tbl-wrap m-cards">
        <table className="cols-inpro">
          <ListCols of="inpro" />
          <SortHead ctx={sc}>
            <tr><SortTh k={PRO_KEY + "code"} ctx={sc}>번호</SortTh><SortTh k={PRO_KEY + "client"} ctx={sc}>클라이언트<span className="sub">담당자</span></SortTh><SortTh k={PRO_KEY + "date"} ctx={sc}>행사일</SortTh><SortTh k={PRO_KEY + "name"} ctx={sc} className="l">행사명</SortTh><SortTh k={PRO_KEY + "req"} ctx={sc}>승인요청</SortTh><SortTh k={PRO_KEY + "team"} ctx={sc}>국 · 팀</SortTh><SortTh k={PRO_KEY + "writer"} ctx={sc}>등록자</SortTh><SortTh k={PRO_KEY + "invoice"} ctx={sc} className="n">계산서</SortTh><SortTh k={PRO_KEY + "expect"} ctx={sc} className="n">견적금액</SortTh><SortTh k={PRO_KEY + "execute"} ctx={sc} className="n">실행금액</SortTh><SortTh k={PRO_KEY + "rate"} ctx={sc} className="n">수익률</SortTh><th className="c print-drop">완료보고서</th><th className="c">승인</th></tr>
          </SortHead>
          <tbody>
            {pros.map(({ p, acts, seen }: ProItem) => {
              return (
                <tr key={p.pro_num}>
                  <td className="nowrap code m-no" data-l="번호">{codeOf(p.project_name) || "-"}</td>
                  <td className="m-client"><b className="cl">{p.client_kor}</b>{p.client_name ? <span className="sub">{p.client_name}</span> : null}</td>
                  <td className="dates m-date">{dateLines(p.project_date)}</td>
                  <td className="wrap name m-title"><Link href={`/projects/${p.pro_num}/edit`}><EventName name={p.project_name} /></Link><PoNone p={p} /></td>
                  <RequestedCell p={p} />
                  <td className="nowrap name-cell" data-l="국 · 팀">{teamName(p.subteam)}{deptLabel(p.subteam) ? <span className="sub">{deptLabel(p.subteam)}</span> : null}</td>
                  <td className="nowrap name-cell" data-l="등록자">{writerOf(box, p)}</td>
                  <ProjectFigureCells f={{ invoice: billedTotalOf(p), reserve: Number(p.reserve_used), expect: Number(p.expect_total), execute: Number(p.execute_total) }} />
                  <td className="c m-step m-first print-drop"><PopLink kind="report" className="btn mini" href={`/projects/${p.pro_num}/preview`}>완료보고서</PopLink></td>
                  <td className="c step m-step"><div className="row-actions tight">{acts.map((a) => <ProjectApprove key={a} p={p} a={a} seen={seen} back={backOf(sc)} reasons={st.rejectReasons} />)}</div><span className="printonly">{byStep(acts)[0].name} 대기</span></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Rest total={proCount} shown={pros.length} oldest={!sc.sort?.key.startsWith(PRO_KEY)}><Link href={restHref("/projects", steps)}>프로젝트 목록</Link>의 「승인 구분」으로 검색해 주세요.</Rest>
    </section>
  );
}

/** 「팀장 없음」만 거르는 목록은 없다. 팀장 차례인 목록에서 표시로 찾는다 */
const TEAM_LEAD: ReadonlySet<StepName> = new Set(["팀장"]);

/** 관리팀에게만: 팀장이 없어 멈춘 프로젝트 */
export function StuckSection({ box }: { box: Inbox }) {
  const { list, total } = box.stuck;
  if (!list.length) return null;
  return (
    <section aria-labelledby="inbox-stuck">
      <h2 id="inbox-stuck">팀장이 없어 보류된 프로젝트 <span className="count">{total}건</span></h2>
      <p className="muted">{noLeaderText(null, "stuck", "국 · 팀")} <Link href="/members">직원 현황 바로 가기</Link></p>
      <div className="tbl-wrap m-cards">
        <table className="cols-stuckpro">
          <ListCols of="stuckpro" />
          <thead><tr><th>번호</th><th>행사일</th><th className="l">행사명</th><th>국 · 팀</th><th>등록자</th><th className="c">팀장</th></tr></thead>
          <tbody>
            {list.map((p) => (
              <tr key={p.pro_num}>
                <td className="nowrap code m-no" data-l="번호">{codeOf(p.project_name) || "-"}</td>
                <td className="dates m-date">{dateLines(p.project_date)}</td>
                <td className="wrap name m-title"><Link href={`/projects/${p.pro_num}/edit`}><EventName name={p.project_name} /></Link></td>
                <td className="nowrap name-cell" data-l="국 · 팀">{teamName(p.subteam) || "팀 없음"}{deptLabel(p.subteam) ? <span className="sub">{deptLabel(p.subteam)}</span> : null}</td>
                <td className="nowrap name-cell" data-l="등록자">{writerOf(box, p)}</td>
                <td className="c" data-l="팀장"><Why className="chip danger" text={noLeaderText(p.subteam, "stuck")}>팀장 없음</Why></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Rest total={total} shown={list.length}><Link href={restHref("/projects", TEAM_LEAD)}>프로젝트 목록</Link>에 「팀장 없음」으로 표시됩니다.</Rest>
    </section>
  );
}

/** 관리팀에게만: 결재할 지금 팀장이 없어 팀장 결재에서 멈춘 페이먼트 (팀장이 내려갔거나 다른 팀으로 옮김) */
export function StuckPaySection({ box }: { box: Inbox }) {
  const { list, total } = box.stuckPays;
  if (!list.length) return null;
  return (
    <section aria-labelledby="inbox-stuck-pay">
      <h2 id="inbox-stuck-pay">팀장이 없어 보류된 페이먼트 <span className="count">{total}건</span></h2>
      <p className="muted">{noLeaderText(null, "stuck", "결재할 팀")} <Link href="/members">직원 현황 바로 가기</Link></p>
      <div className="tbl-wrap m-cards">
        <table className="cols-stuckpay">
          <ListCols of="stuckpay" />
          <thead><tr><th>P.NO</th><th className="l">행사명</th><th className="co">업체(페이먼트)</th><th>등록일</th><th>행사일</th><th className="n">금액</th><th>등록자</th><th>결재할 팀</th><th className="c">팀장</th></tr></thead>
          <tbody>
            {list.map((p) => (
              <tr key={p.num}>
                <PayLeadCells p={p} />
                <PayMoneyCell p={p} />
                <PayWriterCell p={p} />
                <td className="nowrap name-cell" data-l="결재할 팀">{p.approver_team?.trim() || "팀 없음"}</td>
                <td className="c" data-l="팀장"><Why className="chip danger" text={noLeaderText(p.approver_team, "stuck")}>팀장 없음</Why></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Rest total={total} shown={list.length}><Link href={restHref("/payments", TEAM_LEAD)}>페이먼트 목록</Link>에 「팀장 없음」으로 표시됩니다.</Rest>
    </section>
  );
}

/** 내가 올린 것만 거른 목록 주소. 해와 상관없이 */
const mineHref = (base: string, me: Member, confirm: string) => base + qs({ gyear: "all", confirm, writer: me.neo_id });

/** 묶인 항목이 삭제되어 그대로는 올릴 수 없는 내 페이먼트의 표시 */
const goneSign = (p: PaymentRow) => (Number(p.lines_gone) ? [SIGN.gone] : undefined);

/** 반려되어 돌아온 내 페이먼트 */
export function ReturnedSection({ me, box }: Pick<Ctx, "me" | "box">) {
  const { returned } = box;
  if (!returned.list.length) return null;
  return (
    <section aria-labelledby="inbox-back">
      <h2 id="inbox-back">반려된 내 페이먼트 <span className="count">{returned.total}건</span></h2>
      <div className="tbl-wrap m-cards">
        <table className="cols-backpay">
          <ListCols of="backpay" />
          <thead><tr><th>P.NO</th><th className="l">행사명</th><th className="co">업체(페이먼트)</th><th>등록일</th><th>행사일</th><th className="n">금액</th><th className="c">반려</th></tr></thead>
          <tbody>
            {returned.list.map((p) => (
              <tr key={p.num}>
                <PayLeadCells p={p} signs={goneSign(p)} />
                <PayMoneyCell p={p} />
                <td className="c m-step m-first back-act" data-l="반려"><RejectedChip p={p} /> <PayOpen p={p}>수정</PayOpen></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Rest total={returned.total} shown={returned.list.length}><Link href={mineHref("/payments", me, "R")}>페이먼트 목록</Link>에서 볼 수 있습니다.</Rest>
    </section>
  );
}

/** 등록만 하고 승인요청하지 않은 내 페이먼트. 승인요청은 내용을 확인하고 하도록 페이먼트 화면을 연다 */
export function DraftSection({ me, box }: Pick<Ctx, "me" | "box">) {
  const { list, total } = box.drafts;
  if (!list.length) return null;
  return (
    <section aria-labelledby="inbox-draft">
      <h2 id="inbox-draft">승인요청 전 내 페이먼트 <span className="count">{total}건</span></h2>
      <div className="tbl-wrap m-cards">
        <table className="cols-draftpay">
          <ListCols of="draftpay" />
          <thead><tr><th>P.NO</th><th className="l">행사명</th><th className="co">업체(페이먼트)</th><th>등록일</th><th>행사일</th><th className="n">금액</th><th className="print-drop"><span className="sr">승인요청</span></th></tr></thead>
          <tbody>
            {list.map((p) => (
              <tr key={p.num}>
                <PayLeadCells p={p} signs={goneSign(p)} />
                <PayMoneyCell p={p} />
                <td className="c m-step m-first print-drop"><div className="row-actions tight"><PayOpen p={p} tone={PAY_REQUEST_TONE}>승인요청</PayOpen></div></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Rest total={total} shown={list.length}><Link href={mineHref("/payments", me, "N")}>페이먼트 목록</Link>에서 볼 수 있습니다.</Rest>
    </section>
  );
}

/** 반려되어 돌아온 내 프로젝트 (완료 승인요청) */
export function ReturnedProSection({ me, box }: Pick<Ctx, "me" | "box">) {
  const { list, total } = box.returnedPros;
  if (!list.length) return null;
  return (
    <section aria-labelledby="inbox-back-pro">
      <h2 id="inbox-back-pro">반려된 내 프로젝트 <span className="count">{total}건</span></h2>
      <div className="tbl-wrap m-cards">
        <table className="cols-backpro">
          <ListCols of="backpro" />
          <thead><tr><th>번호</th><th>행사일</th><th className="l">행사명</th><th className="c">반려</th><th className="l">사유</th></tr></thead>
          <tbody>
            {list.map((p) => (
              <tr key={p.pro_num}>
                <td className="nowrap code m-no" data-l="번호">{codeOf(p.project_name) || "-"}</td>
                <td className="dates m-date">{dateLines(p.project_date)}</td>
                <td className="wrap name m-title"><Link href={`/projects/${p.pro_num}/edit`}><EventName name={p.project_name} /></Link></td>
                <td className="c m-step m-first back-act" data-l="반려"><span className="chip danger">{PROJECT_REJECT_LABEL[p.last_action as ProjectRejectAction]}</span> <Link className="btn mini" href={`/projects/${p.pro_num}/edit`}>수정<span className="sr"> {shownName(p.project_name)}</span><LinkWait /></Link><span className="sub">{p.last_actor}</span></td>
                <td className="wrap m-full" data-l="사유">{p.last_reason}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Rest total={total} shown={list.length}><Link href={mineHref("/projects", me, "R")}>프로젝트 목록</Link>에서 볼 수 있습니다.</Rest>
    </section>
  );
}

/** 내가 올려 결재 중인 페이먼트: 지금 누구 차례이고 며칠째인지. 아직 아무도 승인하지 않았으면 여기서 요청을 취소할 수 있다 */
export function InFlightSection({ me, st, box }: Ctx) {
  const { list, total } = box.inFlight;
  if (!list.length) return null;
  return (
    <section aria-labelledby="inbox-mine">
      <h2 id="inbox-mine">결재 중인 내 페이먼트 <span className="count">{total}건</span></h2>
      <div className="tbl-wrap m-cards">
        <table className="cols-minepay">
          <ListCols of="minepay" />
          <thead><tr><th>P.NO</th><th className="l">행사명</th><th className="co">업체(페이먼트)</th><th>승인요청</th><th>행사일</th><th className="n">금액</th><th>지급예정일</th><th className="c">결재 차례</th></tr></thead>
          <tbody>
            {list.map((p) => (
              <tr key={p.num}>
                <PayLeadCells p={p} waiting />
                <PayMoneyCell p={p} />
                <PayDueCell p={p} editable={false} approveForm={false} back={BACK} moved={box.dueMoved.get(p.num)} />
                <td className="c step m-step m-first" data-l="결재 차례">
                  <div className="step-set">
                    <span>{turnText(p, box.writerName)}</span>
                    <PaymentButtons me={me} p={p} back={BACK} reasons={st.rejectReasons} compact only={["requestCancel"]} />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Rest total={total} shown={list.length}><Link href={mineHref("/payments", me, "O")}>페이먼트 목록</Link>에서 볼 수 있습니다.</Rest>
    </section>
  );
}

/** 내가 올려 결재 중인 프로젝트: 지금 누구 차례인지 (결재 중인 내 페이먼트와 같은 뜻) */
export function InFlightProSection({ me, box }: Pick<Ctx, "me" | "box">) {
  const { list, total } = box.inFlightPros;
  if (!list.length) return null;
  return (
    <section aria-labelledby="inbox-mine-pro">
      <h2 id="inbox-mine-pro">결재 중인 내 프로젝트 <span className="count">{total}건</span></h2>
      <div className="tbl-wrap m-cards">
        <table className="cols-minepro">
          <ListCols of="minepro" />
          <thead><tr><th>번호</th><th>행사일</th><th className="l">행사명</th><th>승인요청</th><th className="c">결재 차례</th></tr></thead>
          <tbody>
            {list.map((p) => (
              <tr key={p.pro_num}>
                <td className="nowrap code m-no" data-l="번호">{codeOf(p.project_name) || "-"}</td>
                <td className="dates m-date">{dateLines(p.project_date)}</td>
                <td className="wrap name m-title"><Link href={`/projects/${p.pro_num}/edit`}><EventName name={p.project_name} /></Link></td>
                <RequestedCell p={p} />
                <td className="c" data-l="결재 차례">{projectTurnText(p, leaderOf(box.leaders, p.subteam), box.writerName)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Rest total={total} shown={list.length} oldest>프로젝트 목록의 <Link href={mineHref("/projects", me, "A")}>팀장·관리팀 승인 대기</Link>와 <Link href={mineHref("/projects", me, "Y")}>대표 승인 대기</Link>에서 볼 수 있습니다.</Rest>
    </section>
  );
}
