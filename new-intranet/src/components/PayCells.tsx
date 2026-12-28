import { Why } from "@/components/Why";
import { PayDueField } from "./PayDueField";
import { dueKeep } from "@/lib/keepForm";
import Link from "next/link";
import { signedAmount, won } from "@/lib/money";
import { projectDateLines, showDate, showDates, toIso } from "@/lib/dates";
import type { AccountMatch } from "@/lib/bankAccount";
import { rejectLabel, rejectedStepOf } from "@/lib/rules";
import { shownName } from "@/lib/projectCode";
import { personName } from "@/lib/personName";
import type { PaymentRow } from "@/lib/repo/payments";
import { PopLink } from "./Pop";
import { AccountDiff } from "./AccountDiff";
import { ActionForm } from "./ActionForm";
import { orDash } from "./Dash";
import { savePayDue } from "@/app/(app)/payments/actions";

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
      <td className="nowrap code m-no" data-l="P.NO">{p.num}</td>
      <td className="wrap ev m-sub"><Link href={`/projects/${p.pro_num}/lines`}>{shownName(p.project_name)}</Link></td>
      <td className="wrap co m-title" title={(p.com_name ?? "").trim() || undefined}><PopLink kind="pay" href={`/payments/request?num=${p.num}`}>{payCompany(p)}</PopLink></td>
      <td className="nowrap" data-l="등록일">{showDate(p.app_date)}</td>
      {/* 행사일은 프로젝트 목록처럼 늘 시작일·끝일 두 줄 */}
      <td className="dates" data-l="행사일">{projectDateLines(p.project_date).map((d, i) => <span key={i}>{d}</span>)}</td>
    </>
  );
}

/** 금액 칸: 지급 금액(휴대폰 카드의 「원」은 늘 .amt 뒤에 붙는다: 표시가 붙든 말든 한 곳에서. 예전엔 표시가 붙으면 「원」이 빠졌다, 균형-07), 실행가와 다르면 그 차이, 입금 계좌가 등록 계좌와 다르면 그 표시. gap 은 payAmount.payGap 의 답 */
export function PayMoneyCell({ p, gap = 0, acc }: { p: PaymentRow; gap?: number; acc?: AccountMatch | null }) {
  const money = won(p.pay_money) || p.pay_money;
  return (
    <td className="n m-money">
      <span className="amt">{money}</span>
      {gap ? <Why className="sub gap" text="지급 금액이 묶인 항목의 실행가(세금 포함)와 다릅니다">실행가와 다름 {signedAmount(gap)}</Why> : null}
      <AccountDiff kind={acc} />
    </td>
  );
}

/** 지급희망일 칸: 날짜와 사유 */
export function PayWishCell({ p, why }: { p: PaymentRow; why?: string | null }) {
  return <td data-l="지급희망일">{orDash(showDates(p.pay_date))}{why ? <span className="sub" title="지급희망일 사유">{why}</span> : null}</td>;
}


/**
 * 지급예정일 칸(균형-03). 페이먼트 목록과 결재 대기가 이 부품 하나로 그린다(예전엔 두 화면이 따로 적어 미리 넣는 날짜가 달랐다).
 * 고칠 수 있으면 날짜 칸+「저장」, 아니면 날짜 또는 「-」. 관리팀 승인 단추가 같은 줄에 있으면(approveForm)
 * 날짜 칸을 그 승인 폼(adm-번호)에 묶어 「저장」과 「승인」이 같은 날짜를 보낸다. 아니면 날짜만 저장하는 폼을 따로 둔다.
 * 아직 저장하지 않은 날짜(희망일을 미리 넣어 둔 것)는 「저장 전」으로 구분한다.
 */
export function PayDueCell({ p, editable, approveForm, back }: { p: PaymentRow; editable: boolean; approveForm: boolean; back: string }) {
  if (!editable) return <td className="due" data-l="지급예정일">{orDash(showDate(p.due_date))}</td>;
  const form = approveForm ? `adm-${p.num}` : `due-${p.num}`;
  return (
    <td className="due" data-l="지급예정일">
      <span className="due-edit">
        {!approveForm && (
          <ActionForm id={form} action={savePayDue} data-keep={dueKeep(p.num)}>
            <input type="hidden" name="num" value={p.num} />
            <input type="hidden" name="back" value={back} />
          </ActionForm>
        )}
        <PayDueField form={form} saved={p.due_date ?? ""} shown={p.due_date ?? toIso(p.pay_date)} label={`P.NO ${p.num} 지급예정일`} />
        <button className="btn mini" type="submit" form={form} formAction={savePayDue} aria-label={`P.NO ${p.num} 지급예정일 저장`}>저장</button>
        {!p.due_date && <span className="sub due-unsaved">저장 전</span>}
      </span>
    </td>
  );
}

/** 등록자 칸 */
export function PayWriterCell({ p }: { p: PaymentRow }) {
  return <td className="nowrap" data-l="등록자">{personName(p.writer_name, p.pay_wirteid)}</td>;
}

/** 반려 표시: 반려한 단계는 결재 기록(옛 자료는 묶인 줄 상태)으로 안다(rules.rejectedStepOf). 이름표는 rules.rejectLabel 한 곳 */
export function RejectedChip({ p }: { p: Pick<PaymentRow, "line_status" | "last_action"> }) {
  return <span className="chip danger">{rejectLabel(rejectedStepOf(p))}</span>;
}
