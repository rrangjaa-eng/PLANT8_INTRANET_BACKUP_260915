import Link from "next/link";
import { won } from "@/lib/money";
import { invoiceTotalOf } from "@/lib/invoices";
import { DATE_RANGE, projectDateLines, showDate, toIso } from "@/lib/dates";
import { deptLabel, teamName, type Member } from "@/lib/roles";
import { isLoss, noLeaderText, paymentDueEditable, rateText, type PaymentAction } from "@/lib/rules";
import { PayLeadCells, PayMoneyCell, PayWishCell, PayWriterCell, RejectedChip } from "@/components/PayCells";
import type { getSettings } from "@/lib/settings";
import { payGap } from "@/lib/payAmount";
import { listCode, shownName } from "@/lib/projectCode";
import type { ProjectRow } from "@/lib/repo/projects";
import { ConfirmButton } from "@/components/Confirm";
import { PaymentButtons } from "@/components/PaymentButtons";
import { PopLink } from "@/components/Pop";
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
const writerOf = (box: Inbox, p: ProjectRow) => box.writerName.get(p.writeid ?? "") ?? p.writeid;


type Ctx = { me: Member; st: Awaited<ReturnType<typeof getSettings>>; box: Inbox };

/** 단계 이름: 서로 다른 단계의 건이 함께 올라와 있을 때만 단추 위에 적는다 (보통은 한 단계뿐이라 칸 머리 「결재」로 충분하다) */
const stepName = (show: readonly PaymentAction[]) => (show.includes("leaderApprove") ? "팀장" : show.includes("adminApprove") ? "관리팀" : "대표");

/** 페이먼트 한 줄: 칸과 부품은 페이먼트 목록과 같다 */
function PayRow({ me, st, box, item: { p, show }, mixed }: Ctx & { item: PayItem; mixed: boolean }) {
  const gap = payGap(st.taxRules, p.tax, p.exec_sum, p.pay_money, p.frozen_pay);
  // 지급예정일 칸은 지급예정일 권한(rules.ts paymentDueEditable)으로 정한다. 관리팀 승인 단추가 있으면 승인과 함께 보내고, 없으면(자기 건 등) 날짜만 따로 저장한다
  const due = paymentDueEditable(me, p);
  const dueForm = show.includes("adminApprove") ? `adm-${p.num}` : `due-${p.num}`;
  return (
    <tr>
      <PayLeadCells p={p} />
      <PayMoneyCell p={p} gap={gap} acc={box.accDiff.get(p.num)} />
      <PayWishCell p={p} why={box.why.get(p.num)} />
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
      <PayWriterCell p={p} />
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
                  <td className="nowrap" data-l="국 · 팀">{teamName(p.subteam)}{deptLabel(p.subteam) ? <span className="sub">{deptLabel(p.subteam)}</span> : null}</td>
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
      <p className="muted">{noLeaderText(null, "stuck", "국 · 팀")} <Link href="/members">직원현황 바로 가기</Link></p>
      <div className="tbl-wrap m-cards">
        <table>
          <thead><tr><th>번호</th><th>행사일</th><th>행사명</th><th>국 · 팀</th><th>등록자</th><th className="c">팀장</th></tr></thead>
          <tbody>
            {stuck.map((p) => (
              <tr key={p.pro_num}>
                <td className="nowrap code m-no" data-l="번호">{codeOf(p.project_name) || "-"}</td>
                <td className="dates m-date">{dateLines(p.project_date)}</td>
                <td className="wrap name m-title"><Link href={`/projects/${p.pro_num}/edit`}>{shownName(p.project_name)}</Link></td>
                <td className="nowrap" data-l="국 · 팀">{teamName(p.subteam) || "팀 없음"}{deptLabel(p.subteam) ? <span className="sub">{deptLabel(p.subteam)}</span> : null}</td>
                <td className="nowrap" data-l="등록자">{writerOf(box, p)}</td>
                <td className="c" data-l="팀장"><span className="chip danger" title={noLeaderText(p.subteam, "stuck")}>팀장 없음</span></td>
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
      <p className="muted">{noLeaderText(null, "stuck", "결재할 팀")} 결재할 팀은 등록자의 팀이고, 등록자가 팀을 옮겨 그 프로젝트를 볼 수 없으면 프로젝트 담당 팀입니다. 예전 팀장은 결재할 수 없습니다. <Link href="/members">직원현황 바로 가기</Link></p>
      <div className="tbl-wrap m-cards">
        <table>
          <thead><tr><th>P.NO</th><th>행사명</th><th className="co">업체(페이먼트)</th><th>등록일</th><th>행사일</th><th className="n">금액</th><th>등록자</th><th>결재할 팀</th><th className="c">팀장</th></tr></thead>
          <tbody>
            {stuckPays.map((p) => (
              <tr key={p.num}>
                <PayLeadCells p={p} />
                <PayMoneyCell p={p} />
                <PayWriterCell p={p} />
                <td className="nowrap" data-l="결재할 팀">{p.approver_team?.trim() || "팀 없음"}</td>
                <td className="c" data-l="팀장"><span className="chip danger" title={noLeaderText(p.approver_team, "stuck")}>팀장 없음</span></td>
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
                <PayLeadCells p={p} />
                <PayMoneyCell p={p} />
                <td className="c" data-l="반려"><RejectedChip p={p} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
