import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { projectFor } from "@/lib/guards";
import { won, withMsg } from "@/lib/form";
import { isMgmt } from "@/lib/roles";
import { parseQuoNums, paymentEditable, TAX_OPTIONS } from "@/lib/rules";
import { getLines } from "@/lib/repo/lines";
import { getPayment } from "@/lib/repo/payments";
import { partnerByCompany } from "@/lib/repo/masters";
import { approvalLog } from "@/lib/repo/projects";
import { getMemberById } from "@/lib/repo/members";
import { Flash } from "@/components/Flash";
import { PaymentButtons } from "@/components/PaymentButtons";
import { PrintButton } from "@/components/PrintButton";
import { ConfirmButton } from "@/components/Confirm";
import { requestPaymentAction, savePaymentAction } from "../actions";

const ACTION: Record<string, string> = {
  request: "승인요청",
  leaderApprove: "팀장 승인",
  leaderReject: "팀장 반려",
  adminApprove: "관리팀 승인",
  adminReject: "관리팀 반려",
  ceoApprove: "대표 승인",
  ceoReset: "대표 리셋(반려)",
  delete: "삭제",
};

const yn = (v: string | null) => ((v ?? "").trim() === "Y" ? "승인" : "-");

/** 지급요청서 (옛 preview/paymentwrite 팝업) */
export default async function PaymentRequestPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireUser();
  const raw = await searchParams;
  const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const q = { msg: first(raw.msg), error: first(raw.error) };
  const existing = first(raw.num) ? await getPayment(Number(first(raw.num))) : undefined;
  if (first(raw.num) && !existing) redirect(withMsg("/payments", "지급요청서를 찾을 수 없습니다.", "error"));
  const proNum = existing?.pro_num ?? Number(first(raw.pro_num));
  const p = await projectFor(me, proNum);
  const lineNums = existing
    ? parseQuoNums(existing.quo_num)
    : [...new Set((Array.isArray(raw.line) ? raw.line : [raw.line ?? ""]).map(Number).filter((n) => n > 0))];
  if (!lineNums.length) redirect(withMsg(`/projects/${proNum}/lines`, "지급요청할 줄을 골라 주세요.", "error"));
  const lines = await getLines(proNum, lineNums);
  const company = existing?.com_name ?? lines[lines.length - 1]?.quo_company ?? "";
  const partner = !existing && company ? await partnerByCompany(company) : undefined;
  const writer = existing?.pay_wirteid ? await getMemberById(existing.pay_wirteid) : me;
  const log = existing ? await approvalLog("payment", existing.num) : [];
  const mine = !existing || (existing.pay_wirteid ?? "").trim() === me.neo_id || isMgmt(me);
  const editable = paymentEditable(existing ?? null) && mine;
  const sumExpect = lines.reduce((s, l) => s + Number(l.quo_expect), 0);
  const sumExec = lines.reduce((s, l) => s + Number(l.quo_execute), 0);
  const v = {
    pay_money: existing?.pay_money ?? (sumExec ? sumExec.toLocaleString("ko-KR") : ""),
    tax: existing?.tax ?? "없음",
    pay_name: existing?.pay_name ?? partner?.contact_name ?? "",
    pay_phone: existing?.pay_phone ?? partner?.contact_phone ?? "",
    pay_date: existing?.pay_date ?? "",
    pay_account: existing?.pay_account ?? partner?.account_number ?? "",
    remark: existing?.remark ?? "",
  };
  const back = existing ? `/payments/request?num=${existing.num}` : "";
  const rejected = (existing?.PAY_STATUS ?? "").trim() === "R";
  const lastReject = [...log].reverse().find((l) => l.reason);

  return (
    <div className="report">
      <div className="head noprint">
        <h1>지급요청서 {existing ? <small className="muted">P.NO {existing.num}</small> : <small className="muted">새로 쓰기</small>}</h1>
        <div className="row-actions">
          <PrintButton />
          <Link className="btn" href={`/projects/${p.pro_num}/lines`}>페이먼트로</Link>
          <Link className="btn" href="/payments">지급요청 목록</Link>
        </div>
      </div>
      <Flash q={q} />
      {rejected && lastReject && (
        <div className="flash error" role="alert">반려됨 · {lastReject.actor_name} · {lastReject.created_at}<br />사유: {lastReject.reason}</div>
      )}
      <dl className="meta">
        <dt>클라이언트</dt><dd>{p.client_kor}</dd>
        <dt>행사명</dt><dd>{p.project_name}</dd>
        <dt>행사일</dt><dd>{p.project_date}</dd>
        <dt>장소</dt><dd>{p.project_place}</dd>
        <dt>업체</dt><dd>{company || <span className="error">업체명이 비어 있습니다. 페이먼트 화면에서 줄의 업체를 먼저 채워 주세요.</span>}</dd>
        <dt>작성자</dt><dd>{writer?.neo_name}</dd>
      </dl>
      <table className="tbl-cyan">
        <thead><tr><th>번호</th><th>항목</th><th className="n">단가</th><th className="n">수량</th><th className="n">견적가</th><th className="n">실행가</th></tr></thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.num}><td>{l.num}</td><td>{l.cate1_name} / {l.cate2_name}</td><td className="n">{won(l.quo_price)}</td><td className="n">{won(l.quo_soo)}</td><td className="n">{won(l.quo_expect)}</td><td className="n">{won(l.quo_execute)}</td></tr>
          ))}
        </tbody>
        <tfoot><tr className="total"><td colSpan={4}>합계</td><td className="n">{won(sumExpect)}</td><td className="n">{won(sumExec)}</td></tr></tfoot>
      </table>

      <form action={savePaymentAction} className="panel form-grid">
        <input type="hidden" name="num" value={existing?.num ?? ""} />
        <input type="hidden" name="pro_num" value={p.pro_num} />
        {!existing && lineNums.map((n) => <input key={n} type="hidden" name="line" value={n} />)}
        <fieldset disabled={!editable} className="wide form-grid">
          <label>지급 금액 *<input className="num" name="pay_money" defaultValue={v.pay_money} required maxLength={45} /></label>
          <label>세금
            <select name="tax" defaultValue={v.tax}>{TAX_OPTIONS.map((t) => <option key={t}>{t}</option>)}</select>
          </label>
          <label>예금주<input name="pay_name" defaultValue={v.pay_name} maxLength={45} /></label>
          <label>연락처<input name="pay_phone" defaultValue={v.pay_phone} maxLength={45} /></label>
          <label>지급희망일<input name="pay_date" defaultValue={v.pay_date} placeholder="2026-11-20" maxLength={45} /></label>
          <label className="wide">계좌<input name="pay_account" defaultValue={v.pay_account} maxLength={200} /></label>
          <label className="wide">세부사항 *<textarea name="pay_remark" defaultValue={v.remark} required rows={4} maxLength={2000} placeholder="무엇에 대한 지급인지 적어 주세요 (예: 무대 설치 2일, 인력 4명)" /></label>
        </fieldset>
        {editable && <div className="wide actions"><button className="btn primary" type="submit" disabled={!company}>저장</button></div>}
      </form>

      {existing && (
        <div className="panel">
          <h2>결재</h2>
          <table className="sign">
            <thead><tr><th>담당</th><th>팀장</th><th>관리팀</th><th>대표</th></tr></thead>
            <tbody><tr>
              <td>{(existing.PAY_STATUS ?? "").trim() === "Y" ? "요청" : rejected ? "반려" : "요청 전"}</td>
              <td>{yn(existing.REQ_MANAGER)}{(existing.REQ_MANAGER ?? "").trim() === "Y" && existing.REQ_MANAGER_NAME ? ` ${existing.REQ_MANAGER_NAME}` : ""}</td>
              <td>{yn(existing.REQ_ADMIN)}</td>
              <td>{yn(existing.REQ_CEO)}</td>
            </tr></tbody>
          </table>
          <div className="row-actions noprint">
            {editable && (
              <form action={requestPaymentAction}>
                <input type="hidden" name="num" value={existing.num} />
                <ConfirmButton message="승인요청 하시겠습니까?" className="btn primary">승인요청</ConfirmButton>
              </form>
            )}
            <PaymentButtons me={me} p={existing} back={back} />
          </div>
          {log.length > 0 && (
            <ul className="log">
              {log.map((l, i) => <li key={i}>{l.created_at} · {l.actor_name} · {ACTION[l.action] ?? l.action}{l.reason ? ` · 사유: ${l.reason}` : ""}</li>)}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
