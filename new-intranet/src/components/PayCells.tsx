import { EventName } from "@/components/EventName";
import { Why } from "@/components/Why";
import { PayDueField } from "./PayDueField";
import { dueKeep } from "@/lib/keepForm";
import Link from "next/link";
import { signedAmount, won } from "@/lib/money";
import { projectDateLines, showDate, showDates, showTime } from "@/lib/dates";
import type { AccountMatch } from "@/lib/bankAccount";
import { duePrefill, rejectLabel, rejectedStepOf, toInt } from "@/lib/rules";
import { yes } from "@/lib/flags";
import { nowFormulaPay, nowFormulaText } from "@/lib/oddValues";
import { taxNameOf, type TaxRule } from "@/lib/taxFormula";
import { dueSeenOf } from "@/lib/round";
import { personName } from "@/lib/personName";
import { PAYMENT_BODY, requestedAt, type PaymentRow } from "@/lib/repo/payments";
import { verOf } from "@/lib/ver";
import type { DueChange } from "@/lib/repo/paymentSigns";
import { daysText } from "./Turn";
import { PopLink } from "./Pop";
import { AccountDiff } from "./AccountDiff";
import { FilesButton } from "./FileViewer";
import { ActionForm } from "./ActionForm";
import type { BtnTone } from "./btnTone";
import { orDash } from "./Dash";
import { savePayDue } from "@/app/(app)/payments/actions";

/*
 * 페이먼트 한 줄의 칸 부품. 페이먼트 목록과 결재 대기(페이먼트·반려되어 돌아온 것·팀장 없어 멈춘 것)가
 * 같은 칸을 이 부품으로만 그린다. 예전엔 화면마다 행사명([번호] 유무)·행사일(한 줄/두 줄)·금액 칸을 따로 적어 같은 건이 다르게 보였다.
 * 칸 너비 같은 화면별 모양은 CSS(.inbox td.co 등)가 정하고, 칸 내용·이름표는 여기 한 곳이 정한다.
 */

/** 업체 칸 글자: 비었으면 비었다고 */
export const payCompany = (p: Pick<PaymentRow, "com_name">) => (p.com_name ?? "").trim() || "(업체명 없음)";

/** P.NO · 행사명 · 업체(페이먼트) · 등록일 · 행사일: 페이먼트 표의 앞 다섯 칸. waiting(결재 대기): 등록일 자리에 승인요청한 날과 「5일째」 (등록일은 처음 임시저장한 날이라 기다린 날이 아니다). signs: 승인 전에 요청서에서 볼 것(paymentSigns.listSigns), 누르면 요청서가 열린다. detail(결재할 목록): 업체 아래에 세부사항 첫 줄. 무엇에 대한 돈인지 보려고 건마다 요청서를 열지 않게 */
export function PayLeadCells({ p, waiting = false, signs, detail = waiting }: { p: PaymentRow; waiting?: boolean; signs?: string[]; detail?: boolean }) {
  const memo = detail ? (p.remark ?? "").trim() : "";
  return (
    <>
      <td className="nowrap code m-no" data-l="P.NO">{p.num}</td>
      <td className="wrap ev m-sub">{p.project_open ? <Link href={`/projects/${p.pro_num}/lines`}><EventName name={p.project_name} /></Link> : <EventName name={p.project_name} />}</td>
      <td className="wrap co m-title" title={(p.com_name ?? "").trim() || undefined}><PopLink kind="pay" href={`/payments/request?num=${p.num}`}>{payCompany(p)}</PopLink><FilesButton num={p.num} n={Number(p.file_n)} ver={verOf(p, PAYMENT_BODY)} />
        {signs?.length ? <span className="sub signs"><PopLink kind="pay" href={`/payments/request?num=${p.num}`} title="페이먼트를 열어 확인해 주세요">{signs.join(" · ")}</PopLink></span> : null}
        {memo ? <span className="sub pay-memo" title={memo}>{memo.split("\n")[0].trim()}</span> : null}</td>
      {waiting
        ? <td className="nowrap" data-l="승인요청">{orDash(showDate(requestedAt(p)))}<span className="sub">{daysText(requestedAt(p))}</span></td>
        : <td className="nowrap" data-l="등록일">{showDate(p.app_date)}{showTime(p.app_date) ? <span className="sub">{showTime(p.app_date)}</span> : null}</td>}
      {/* 행사일은 프로젝트 목록처럼 늘 시작일·끝일 두 줄 */}
      <td className="dates" data-l="행사일">{projectDateLines(p.project_date).map((d, i) => <span key={i}>{d}</span>)}</td>
    </>
  );
}

/** 저장·승인요청하는 페이먼트 화면을 여는 단추. 묶인 항목이 삭제된 건은 고치거나 올릴 수 없고 삭제만 되므로 「보기」다 */
export function PayOpen({ p, tone, children }: { p: Pick<PaymentRow, "num" | "lines_gone">; tone?: BtnTone; children: React.ReactNode }) {
  const gone = !!Number(p.lines_gone);
  return <PopLink kind="pay" className={`btn mini${tone && !gone ? ` ${tone}` : ""}`} href={`/payments/request?num=${p.num}`}>{gone ? "보기" : children}<span className="sr"> P.NO {p.num}</span></PopLink>;
}

/** 금액 칸: 지급 금액(휴대폰 카드의 「원」은 늘 .amt 뒤에 붙는다: 표시가 붙든 말든 한 곳에서. 예전엔 표시가 붙으면 「원」이 빠졌다, 균형-07), 실행가와 다르면 그 차이, 입금 계좌가 등록 계좌와 다르면 그 표시. gap 은 payAmount.payGap 의 답. detail(결재할 목록): 세금 구분. rules(세금 계산식)를 주면 식이 바뀐 뒤 결재 중인 옛 금액에 지금 식의 금액을 붙인다 */
export function PayMoneyCell({ p, gap = 0, acc, detail = false, rules }: { p: PaymentRow; gap?: number; acc?: AccountMatch | null; detail?: boolean; rules?: readonly TaxRule[] }) {
  const now = rules ? nowFormulaPay({ rules, tax: p.tax, supply: p.supply, pay: toInt(p.pay_money), done: yes(p.REQ_CEO) }) : null;
  const money = won(p.pay_money) || p.pay_money;
  return (
    <td className="n m-money">
      <span className="amt">{money}</span>
      {detail ? <span className="sub pay-tax">{taxNameOf(p.tax)}</span> : null}
      {gap ? <Why className="sub gap" text="지급 금액이 묶인 항목의 실행가(세금 포함)와 다릅니다">실행가와 다름 {signedAmount(gap)}</Why> : null}
      {now !== null ? <span className="sub gap">{nowFormulaText(now)}</span> : null}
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
 * 아직 저장하지 않은 날짜에는 PayDueField 가 「저장 전」을 붙인다.
 */
export function PayDueCell({ p, editable, approveForm, back, moved }: {
  p: PaymentRow; editable: boolean; approveForm: boolean; back: string;
  /** 최근에 바뀌었으면 그 앞 날짜 (paymentSigns.dueChanges) */ moved?: DueChange;
}) {
  const note = moved ? <DueMoved c={moved} /> : null;
  if (!editable) return <td className="due" data-l="지급예정일">{orDash(showDate(p.due_date))}{note}</td>;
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
        <PayDueField form={form} seen={dueSeenOf(p)} saved={p.due_date ?? ""} wish={duePrefill(p)} approve={approveForm} label={`P.NO ${p.num} 지급예정일`}
          save={{ action: savePayDue, className: "btn mini", text: "저장", label: `P.NO ${p.num} 지급예정일 저장` }} />
      </span>
      {note}
    </td>
  );
}

/** 지금 날짜 옆의 「2026.12.10에서 바뀜」(며칠 사이의 처음 날짜): 담당자가 업체에 옛 날짜로 답하지 않게 며칠 동안 보인다 (여러 명이 쓸 때 보고서 25번) */
export function DueMoved({ c }: { c: DueChange }) {
  return <Why className="sub due-moved noprint" text={`지급예정일이 ${showDate(c.at)}에 바뀌었습니다. 그전 날짜: ${c.before}`}>{c.before}에서 바뀜</Why>;
}

/** 등록자 칸. team: 이름 아래에 팀을 작게 */
export function PayWriterCell({ p, team = false }: { p: PaymentRow; team?: boolean }) {
  const t = team ? (p.writer_team ?? "").trim() : "";
  return <td className="nowrap name-cell" data-l="등록자">{personName(p.writer_name, p.pay_wirteid)}{t ? <span className="sub">{t}</span> : null}</td>;
}

/** 반려 표시: 반려한 단계는 결재 기록(옛 자료는 묶인 줄 상태)으로 안다(rules.rejectedStepOf). 이름표는 rules.rejectLabel 한 곳 */
export function RejectedChip({ p }: { p: Pick<PaymentRow, "line_status" | "last_action"> }) {
  return <span className="chip danger">{rejectLabel(rejectedStepOf(p))}</span>;
}
