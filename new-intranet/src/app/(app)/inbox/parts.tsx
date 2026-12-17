import Link from "next/link";
import { signedAmount, won } from "@/lib/money";
import { invoiceTotalOf } from "@/lib/invoices";
import { DATE_RANGE, projectDateLines, showDate, showDates, toIso } from "@/lib/dates";
import type { Member } from "@/lib/roles";
import { isLoss, PAY_STEP_NAME, paymentDueEditable, rateText, rejectedStepOf, type PaymentAction } from "@/lib/rules";
import type { getSettings } from "@/lib/settings";
import { payGap } from "@/lib/payAmount";
import { listCode, shownName } from "@/lib/projectCode";
import type { PaymentRow } from "@/lib/repo/payments";
import type { ProjectRow } from "@/lib/repo/projects";
import { ConfirmButton } from "@/components/Confirm";
import { PaymentButtons } from "@/components/PaymentButtons";
import { PopLink } from "@/components/Pop";
import { AccountDiff } from "@/components/AccountDiff";
import { projectApprove } from "../projects/actions";
import { savePayDue } from "../payments/actions";
import { MAX, type Inbox, type PayItem, type ProItem } from "./load";
import { ActionForm } from "@/components/ActionForm";

/*
 * 결재 대기의 묶음들. 묶음마다 표 한 벌만 그린다(G1-13). PC에서는 페이먼트·프로젝트 목록과 같은 표이고,
 * 휴대폰(760px 이하)에서는 목록 화면과 같은 규칙(.m-cards, 칸의 m-*·data-l)으로 같은 표가 카드로 바뀐다.
 * 같은 칸을 두 번 그리지 않으므로 입력값을 서로 베끼는 일이 없다.
 */

export const BACK = "/inbox";

/** 행사일을 프로젝트 목록처럼 시작일·끝일 두 줄로 */
const dateLines = (v: string | null | undefined) => projectDateLines(v).map((d, i) => <span key={i}>{d}</span>);
const codeOf = (name: string | null | undefined) => listCode(name).code;
const comName = (p: PaymentRow) => (p.com_name ?? "").trim() || "(업체명 없음)";
const PayLink = ({ p }: { p: PaymentRow }) => <PopLink kind="pay" href={`/payments/request?num=${p.num}`}>{comName(p)}</PopLink>;
const writerOf = (box: Inbox, p: ProjectRow) => box.writerName.get(p.writeid ?? "") ?? p.writeid;

/** 반려한 단계는 rules.ts rejectedStepOf 로 안다(목록 결재 칸과 같은 규칙). 모르는 옛 자료는 「반려」만 */
const rejectedChip = (p: PaymentRow) => {
  const by = rejectedStepOf(p.line_status);
  return <span className="chip danger">{by ? `${PAY_STEP_NAME[by]} 반려` : "반려"}</span>;
};

type Ctx = { me: Member; st: Awaited<ReturnType<typeof getSettings>>; box: Inbox };

/** 단계 이름: 서로 다른 단계의 건이 함께 올라와 있을 때만 단추 위에 적는다 (보통은 한 단계뿐이라 칸 머리 「결재」로 충분하다) */
const stepName = (show: readonly PaymentAction[]) => (show.includes("leaderApprove") ? "팀장" : show.includes("adminApprove") ? "관리팀" : "대표");

/** 페이먼트 한 줄: 칸과 부품은 페이먼트 목록과 같다 */
function PayRow({ me, st, box, item: { p, show }, mixed }: Ctx & { item: PayItem; mixed: boolean }) {
  const gap = payGap(st.taxRules, p.tax, p.exec_sum, p.pay_money, p.frozen_pay);
  // 지급예정일 칸은 지급예정일 권한(rules.ts paymentDueEditable)으로 정한다. 관리팀 승인 단추가 있으면 승인과 함께 보내고, 없으면(자기 건 등) 날짜만 따로 저장한다
  const due = paymentDueEditable(me, p);
  const dueForm = show.includes("adminApprove") ? `adm-${p.num}` : `due-${p.num}`;
  const money = won(p.pay_money) || p.pay_money;
  return (
    <tr>
      <td className="nowrap m-no" data-l="P.NO">{p.num}</td>
      <td className="wrap ev m-sub"><Link href={`/projects/${p.pro_num}/lines`}>{shownName(p.project_name)}</Link></td>
      <td className="co m-title" title={(p.com_name ?? "").trim() || undefined}><PayLink p={p} /></td>
      <td className="nowrap" data-l="등록일">{showDate(p.app_date)}</td>
      <td className="dates" data-l="행사일">{dateLines(p.project_date)}</td>
      <td className="n m-money">{gap ? <span className="amt">{money}</span> : money}{gap ? <span className="sub gap" title="지급 금액이 묶인 줄의 실행가(세금 포함)와 다릅니다">실행가와 다름 {signedAmount(gap)}</span> : null}<AccountDiff kind={box.accDiff.get(p.num)} /></td>
      <td data-l="지급희망일">{showDates(p.pay_date)}{box.why.get(p.num) ? <span className="sub" title="지급희망일 사유">{box.why.get(p.num)}</span> : null}</td>
      <td className="due" data-l="지급예정일">
        {due ? (
          <span className="due-edit">
            {dueForm !== `adm-${p.num}` && (
              <ActionForm id={dueForm} action={savePayDue}>
                <input type="hidden" name="num" value={p.num} />
                <input type="hidden" name="back" value={BACK} />
              </ActionForm>
            )}
            <input type="date" name="due_date" form={dueForm} defaultValue={p.due_date ?? toIso(p.pay_date)} {...DATE_RANGE} aria-label={`P.NO ${p.num} 지급예정일`} />
            <button className="btn mini" type="submit" form={dueForm} formAction={savePayDue} aria-label={`P.NO ${p.num} 지급예정일 저장`}>저장</button>
            {!p.due_date && <span className="sub due-unsaved">저장 전</span>}
          </span>
        ) : showDate(p.due_date)}
      </td>
      <td className="nowrap" data-l="등록자">{p.writer_name ?? p.pay_wirteid}</td>
      <td className="c step m-step m-first">
        {mixed ? <span className="sub">{stepName(show)}</span> : null}
        <PaymentButtons me={me} p={p} back={BACK} reasons={st.rejectReasons} compact only={[...show]} approveFormId={`adm-${p.num}`} />
      </td>
    </tr>
  );
}

export function PaySection(c: Ctx) {
  const { pays, payCount, payMore } = c.box;
  if (!pays.length) return null;
  const mixed = new Set(pays.map((x) => stepName(x.show))).size > 1;
  return (
    <section aria-labelledby="inbox-pay">
      <h2 id="inbox-pay">페이먼트 <span className="count">{payCount}건</span></h2>
      <div className="tbl-wrap m-cards">
        <table>
          <thead>
            <tr><th>P.NO</th><th>행사명</th><th className="co">업체(페이먼트)</th><th>등록일</th><th>행사일</th><th className="n">금액</th><th>지급희망일</th><th>지급예정일</th><th>등록자</th><th className="c">결재</th></tr>
          </thead>
          <tbody>{pays.map((item) => <PayRow key={item.p.num} {...c} item={item} mixed={mixed} />)}</tbody>
        </table>
      </div>
      {payMore && <p className="muted">한 번에 {MAX}건까지만 보입니다. 나머지는 <Link href="/payments">페이먼트 목록</Link>의 「결재 구분」으로 찾아 주세요.</p>}
    </section>
  );
}

/** 프로젝트 승인 단추 */
function ProApprove({ item: { p, action, label, seen } }: { item: ProItem }) {
  return (
    <ActionForm action={projectApprove}>
      <input type="hidden" name="pro_num" value={p.pro_num} />
      <input type="hidden" name="action" value={action} />
      <input type="hidden" name="_seen" value={seen} />
      <input type="hidden" name="back" value={BACK} />
      <ConfirmButton message={`${label} 하시겠습니까?`} className="btn mini ok">{label}</ConfirmButton>
    </ActionForm>
  );
}

export function ProSection({ box }: { box: Inbox }) {
  const { pros, proCount, proMore } = box;
  if (!pros.length) return null;
  const rate = (p: ProjectRow) => rateText(Number(p.expect_total), Number(p.execute_total));
  const loss = (p: ProjectRow) => isLoss(Number(p.expect_total), Number(p.execute_total));
  return (
    <section aria-labelledby="inbox-pro">
      <h2 id="inbox-pro">프로젝트 <span className="count">{proCount}건</span></h2>
      <div className="tbl-wrap m-cards">
        <table>
          <thead>
            <tr><th>번호</th><th>클라이언트<span className="sub">담당자</span></th><th>행사일</th><th>행사명</th><th>국 · 팀</th><th>등록자</th><th className="n">계산서</th><th className="n">견적금액</th><th className="n">실행가</th><th className="n">수익률</th><th className="c">완료보고서</th><th className="c">승인</th></tr>
          </thead>
          <tbody>
            {pros.map((item) => {
              const { p } = item;
              return (
                <tr key={p.pro_num}>
                  <td className="nowrap code m-no" data-l="번호">{codeOf(p.project_name) || "-"}</td>
                  <td className="m-client"><b className="cl">{p.client_kor}</b>{p.client_name ? <span className="sub">{p.client_name}</span> : null}</td>
                  <td className="dates m-date">{dateLines(p.project_date)}</td>
                  <td className="wrap name m-title"><Link href={`/projects/${p.pro_num}/edit`}>{shownName(p.project_name)}</Link></td>
                  <td className="nowrap" data-l="국 · 팀">{p.subteam}{p.team ? <span className="sub">{p.team}</span> : null}</td>
                  <td className="nowrap" data-l="등록자">{writerOf(box, p)}</td>
                  <td className="n" data-l="계산서">{won(invoiceTotalOf(p))}</td>
                  <td className="n" data-l="견적금액">{won(p.expect_total)}</td>
                  <td className="n" data-l="실행가">{won(p.execute_total)}</td>
                  <td className={loss(p) ? "n loss" : "n"} data-l="수익률">{rate(p)}</td>
                  <td className="c m-step m-first"><PopLink kind="report" className="btn mini" href={`/projects/${p.pro_num}/preview`}>완료보고서</PopLink></td>
                  <td className="c m-step"><ProApprove item={item} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {proMore && <p className="muted">한 번에 {MAX}건까지만 보입니다. 나머지는 <Link href="/projects">프로젝트 목록</Link>의 「승인 구분」으로 찾아 주세요.</p>}
    </section>
  );
}

/** 관리팀에게만: 팀장이 없어 멈춘 프로젝트 */
export function StuckSection({ box }: { box: Inbox }) {
  const { stuck } = box;
  if (!stuck.length) return null;
  return (
    <section aria-labelledby="inbox-stuck">
      <h2 id="inbox-stuck">팀장이 없어 멈춘 프로젝트 <span className="count">{stuck.length}건</span></h2>
      <p className="muted">담당 팀에 팀장이 없어 팀장 승인에서 멈춰 있습니다. <Link href="/members">직원현황</Link>에서 그 팀의 팀장을 지정하면 팀장 승인부터 이어집니다.</p>
      <div className="tbl-wrap m-cards">
        <table>
          <thead><tr><th>번호</th><th>행사일</th><th>행사명</th><th>국 · 팀</th><th>등록자</th><th className="c">팀장</th></tr></thead>
          <tbody>
            {stuck.map((p) => (
              <tr key={p.pro_num}>
                <td className="nowrap code m-no" data-l="번호">{codeOf(p.project_name) || "-"}</td>
                <td className="dates m-date">{dateLines(p.project_date)}</td>
                <td className="wrap name m-title"><Link href={`/projects/${p.pro_num}/edit`}>{shownName(p.project_name)}</Link></td>
                <td className="nowrap" data-l="국 · 팀">{p.subteam || "팀 없음"}{p.team ? <span className="sub">{p.team}</span> : null}</td>
                <td className="nowrap" data-l="등록자">{writerOf(box, p)}</td>
                <td className="c" data-l="팀장"><span className="chip danger">팀장 없음</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** 관리팀에게만: 결재할 지금 팀장이 없어 팀장 결재에서 멈춘 페이먼트 (팀장이 내려갔거나 다른 팀으로 옮김) */
export function StuckPaySection({ box }: { box: Inbox }) {
  const { stuckPays } = box;
  if (!stuckPays.length) return null;
  return (
    <section aria-labelledby="inbox-stuck-pay">
      <h2 id="inbox-stuck-pay">팀장이 없어 멈춘 페이먼트 <span className="count">{stuckPays.length}건</span></h2>
      <p className="muted">작성자 팀에 지금 팀장이 없어 팀장 결재에서 멈춰 있습니다. 예전 팀장은 결재할 수 없습니다. <Link href="/members">직원현황</Link>에서 그 팀의 팀장을 지정하면 새 팀장이 이어서 결재합니다.</p>
      <div className="tbl-wrap m-cards">
        <table>
          <thead><tr><th>P.NO</th><th>행사명</th><th className="co">업체(페이먼트)</th><th className="n">금액</th><th>등록자</th><th className="c">팀장</th></tr></thead>
          <tbody>
            {stuckPays.map((p) => (
              <tr key={p.num}>
                <td className="nowrap m-no" data-l="P.NO">{p.num}</td>
                <td className="wrap ev m-sub"><Link href={`/projects/${p.pro_num}/lines`}>{shownName(p.project_name)}</Link></td>
                <td className="co m-title"><PayLink p={p} /></td>
                <td className="n m-money">{won(p.pay_money) || p.pay_money}</td>
                <td className="nowrap" data-l="등록자">{p.writer_name ?? p.pay_wirteid}</td>
                <td className="c" data-l="팀장"><span className="chip danger">팀장 없음</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {stuckPays.length >= MAX && <p className="muted">한 번에 {MAX}건까지만 보입니다.</p>}
    </section>
  );
}

/** 반려되어 돌아온 내 페이먼트 */
export function ReturnedSection({ box }: { box: Inbox }) {
  const { returned } = box;
  if (!returned.list.length) return null;
  return (
    <section aria-labelledby="inbox-back">
      <h2 id="inbox-back">반려되어 돌아온 내 페이먼트 <span className="count">{returned.total}건</span></h2>
      <p className="muted">페이먼트를 열어 사유를 보고 고친 뒤 다시 승인요청해 주세요.</p>
      <div className="tbl-wrap m-cards">
        <table>
          <thead><tr><th>P.NO</th><th>행사명</th><th className="co">업체(페이먼트)</th><th>등록일</th><th>행사일</th><th className="n">금액</th><th className="c">반려</th></tr></thead>
          <tbody>
            {returned.list.map((p) => (
              <tr key={p.num}>
                <td className="nowrap m-no" data-l="P.NO">{p.num}</td>
                <td className="wrap ev m-sub"><Link href={`/projects/${p.pro_num}/lines`}>{shownName(p.project_name)}</Link></td>
                <td className="co m-title" title={(p.com_name ?? "").trim() || undefined}><PayLink p={p} /></td>
                <td className="nowrap" data-l="등록일">{showDate(p.app_date)}</td>
                <td className="dates" data-l="행사일">{dateLines(p.project_date)}</td>
                <td className="n m-money">{won(p.pay_money) || p.pay_money}</td>
                <td className="c" data-l="반려">{rejectedChip(p)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
