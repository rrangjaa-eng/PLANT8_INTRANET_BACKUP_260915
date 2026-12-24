import Link from "next/link";
import { signedAmount, won } from "@/lib/money";
import { projectDateLines, showDate, showDates } from "@/lib/dates";
import type { AccountMatch } from "@/lib/bankAccount";
import { rejectLabel, rejectedStepOf } from "@/lib/rules";
import { shownName } from "@/lib/projectCode";
import type { PaymentRow } from "@/lib/repo/payments";
import { PopLink } from "./Pop";
import { AccountDiff } from "./AccountDiff";

/*
 * 페이먼트 한 줄의 칸 부품. 페이먼트 목록과 결재 대기(페이먼트·반려되어 돌아온 것·팀장 없어 멈춘 것)가
 * 같은 칸을 이 부품으로만 그린다. 예전엔 화면마다 행사명([번호] 유무)·행사일(한 줄/두 줄)·금액 칸을 따로 적어 같은 건이 다르게 보였다.
 * 칸 너비 같은 화면별 모양은 CSS(.inbox td.co 등)가 정하고, 칸 내용·이름표는 여기 한 곳이 정한다.
 */

/** 업체 칸 글자: 비었으면 비었다고 */
export const payCompany = (p: Pick<PaymentRow, "com_name">) => (p.com_name ?? "").trim() || "(업체명 없음)";

/** P.NO · 행사명 · 업체(페이먼트) · 등록일 · 행사일: 페이먼트 표의 앞 다섯 칸 */
export function PayLeadCells({ p }: { p: PaymentRow }) {
  return (
    <>
      <td className="nowrap m-no" data-l="P.NO">{p.num}</td>
      <td className="wrap ev m-sub"><Link href={`/projects/${p.pro_num}/lines`}>{shownName(p.project_name)}</Link></td>
      <td className="wrap co m-title" title={(p.com_name ?? "").trim() || undefined}><PopLink kind="pay" href={`/payments/request?num=${p.num}`}>{payCompany(p)}</PopLink></td>
      <td className="nowrap" data-l="등록일">{showDate(p.app_date)}</td>
      {/* 행사일은 프로젝트 목록처럼 늘 시작일·끝일 두 줄 */}
      <td className="dates" data-l="행사일">{projectDateLines(p.project_date).map((d, i) => <span key={i}>{d}</span>)}</td>
    </>
  );
}

/** 금액 칸: 지급 금액(휴대폰 카드의 「원」은 늘 .amt 뒤에 붙는다: 표시가 붙든 말든 한 곳에서. 예전엔 표시가 붙으면 「원」이 빠졌다, 균형-07), 실행가와 다르면 그 차이, 받을 계좌가 등록 계좌와 다르면 그 표시. gap 은 payAmount.payGap 의 답 */
export function PayMoneyCell({ p, gap = 0, acc }: { p: PaymentRow; gap?: number; acc?: AccountMatch | null }) {
  const money = won(p.pay_money) || p.pay_money;
  return (
    <td className="n m-money">
      <span className="amt">{money}</span>
      {gap ? <span className="sub gap" title="지급 금액이 묶인 줄의 실행가(세금 포함)와 다릅니다">실행가와 다름 {signedAmount(gap)}</span> : null}
      <AccountDiff kind={acc} />
    </td>
  );
}

/** 지급희망일 칸: 날짜와 사유 */
export function PayWishCell({ p, why }: { p: PaymentRow; why?: string | null }) {
  return <td data-l="지급희망일">{showDates(p.pay_date)}{why ? <span className="sub" title="지급희망일 사유">{why}</span> : null}</td>;
}

/** 등록자 칸 */
export function PayWriterCell({ p }: { p: PaymentRow }) {
  return <td className="nowrap" data-l="등록자">{p.writer_name ?? p.pay_wirteid}</td>;
}

/** 반려 표시: 반려한 단계는 결재 기록(옛 자료는 묶인 줄 상태)으로 안다(rules.rejectedStepOf). 이름표는 rules.rejectLabel 한 곳 */
export function RejectedChip({ p }: { p: Pick<PaymentRow, "line_status" | "last_action"> }) {
  return <span className="chip danger">{rejectLabel(rejectedStepOf(p))}</span>;
}
