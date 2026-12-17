import { QUO_NUM_LEN } from "@/lib/schema";
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { projectFor } from "@/lib/guards";
import { idOf, withMsg } from "@/lib/form";
import { signedAmount, won } from "@/lib/money";
import { verOf } from "@/lib/action";
import { showDate, showDates, showStamp, toIso } from "@/lib/dates";
import { isAdminTeam, isMgmt } from "@/lib/roles";
import { dueOf } from "@/lib/repo/paymentDue";
import { LINE_STATUS, parseQuoNums, paymentActions, paymentDueEditable, paymentEditable, paymentRequestable, projectLocked, toInt } from "@/lib/rules";
import { TaxMoney } from "@/components/TaxMoney";
import { taxCalcBy } from "@/lib/taxFormula";
import { payGap, requestAmounts } from "@/lib/payAmount";
import { PayDateReason } from "@/components/PayDateReason";
import { dateReasonOf } from "@/lib/repo/paymentNotes";
import { accountComplete, partnerAccounts, paymentAccount, registeredAccountCheck, syncPartnerAccounts } from "@/lib/repo/accounts";
import { getLines } from "@/lib/repo/lines";
import { execSum, frozenCalcs, frozenPayOf, getPayment, PAYMENT_VER, paymentAmount, paymentForLine, paymentVisible, signers } from "@/lib/repo/payments";
import { partnersByCompany } from "@/lib/repo/masters";
import { approvalLog } from "@/lib/repo/projects";
import { getMemberById } from "@/lib/repo/members";
import { Flash } from "@/components/Flash";
import { PaymentButtons } from "@/components/PaymentButtons";
import { PrintButton } from "@/components/PrintButton";
import { PaymentPrint } from "@/components/PaymentPrint";
import { PopClose } from "@/components/Pop";
import { ConfirmButton } from "@/components/Confirm";
import { PayeeFields } from "@/components/PayeeFields";
import { Once } from "@/components/Once";
import { getSettings } from "@/lib/settings";
import { savePayDue, savePaymentAction } from "../actions";
import { josa } from "@/lib/josa";
import { ListLink } from "@/components/ListLink";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "페이먼트" };

const ACTION: Record<string, string> = {
  request: "승인요청",
  leaderApprove: "팀장 승인",
  leaderReject: "팀장 반려",
  adminApprove: "관리팀 승인",
  adminReject: "관리팀 반려",
  ceoApprove: "대표 승인",
  ceoReset: "대표 반려",
  delete: "삭제",
};

const yes = (v: string | null) => (v ?? "").trim() === "Y";

/** 지급요청서 (옛 preview/paymentwrite 팝업) */
export default async function PaymentRequestPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireUser();
  const raw = await searchParams;
  const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const q = { msg: first(raw.msg), error: first(raw.error) };
  const payNum = idOf(first(raw.num));
  const existing = payNum ? await getPayment(payNum) : undefined;
  if (first(raw.num) && !existing) redirect(withMsg("/payments", "페이먼트를 찾을 수 없습니다. 이미 삭제되었을 수 있습니다.", "error"));
  if (existing && !(await paymentVisible(me, existing))) redirect(withMsg("/payments", "볼 수 없는 페이먼트입니다. 본인이 올린 것과 팀장은 자기 팀 것만 볼 수 있습니다.", "error"));
  const proNum = existing?.pro_num ?? idOf(first(raw.pro_num));
  const p = await projectFor(me, proNum);
  const linesPage = `/projects/${proNum}/lines`;
  const lineNums = existing
    ? parseQuoNums(existing.quo_num)
    : [...new Set((Array.isArray(raw.line) ? raw.line : [raw.line ?? ""]).map(idOf).filter((n) => n > 0))];
  if (!lineNums.length) redirect(withMsg(linesPage, "페이먼트로 올릴 줄을 골라 주세요. 줄 왼쪽의 선택 칸을 체크한 뒤 「그룹페이먼트」를 누르거나, 줄 오른쪽의 「페이먼트등록」을 누릅니다.", "error"));
  const lines = await getLines(proNum, lineNums);

  if (!existing) {
    // 새로 쓸 수 없는 경우는 빈 요청서를 보여 주지 않고 페이먼트 화면으로 돌려보내 까닭을 알려 준다
    if (lines.length !== lineNums.length) redirect(withMsg(linesPage, "고른 줄을 찾을 수 없습니다. 이미 지워졌을 수 있습니다. 다시 골라 주세요.", "error"));
    for (const l of lines) {
      const made = await paymentForLine(proNum, l.num);
      if (made) {
        if (lines.length === 1 && (await paymentVisible(me, made))) redirect(withMsg(`/payments/request?num=${made.num}`, "이 줄은 이미 페이먼트가 있어 그 페이먼트를 열었습니다."));
        if (lines.length === 1) redirect(withMsg(linesPage, `이 줄은 이미 다른 사람이 올린 페이먼트(P.NO ${made.num})가 있습니다.`, "error"));
        redirect(withMsg(linesPage, `고른 줄 가운데 이미 페이먼트(P.NO ${made.num})가 있는 줄이 있습니다. 그 줄을 빼고 다시 골라 주세요.`, "error"));
      }
      const st = (l.pay_status ?? LINE_STATUS.registered).trim();
      if (st !== LINE_STATUS.registered && st !== "페이먼트") redirect(withMsg(linesPage, `고른 줄 가운데 페이먼트로 올릴 수 없는 줄(${st})이 있습니다.`, "error"));
    }
    const names = [...new Set(lines.map((l) => (l.quo_company ?? "").trim()))];
    if (names.includes(""))
      redirect(withMsg(linesPage, projectLocked(p)
        ? "업체명이 비어 있는 줄은 페이먼트를 올릴 수 없습니다. 관리팀·대표 승인이 끝난 프로젝트라 줄을 고칠 수 없습니다."
        : "업체명이 비어 있는 줄은 페이먼트를 올릴 수 없습니다. 표에서 업체명을 적고 「일괄 저장」한 뒤 다시 눌러 주세요.", "error"));
    if (names.length > 1) redirect(withMsg(linesPage, `「그룹페이먼트」는 업체명이 같은 줄끼리만 할 수 있습니다. 고른 줄의 업체: ${names.join(", ")}`, "error"));
    if (names[0].length > 45) redirect(withMsg(linesPage, `업체명이 ${names[0].length}자입니다. 페이먼트에는 45자까지 들어갑니다. 줄의 업체명을 줄여 주세요.`, "error"));
    if (lineNums.join(",").length > QUO_NUM_LEN) redirect(withMsg(linesPage, `한 페이먼트에 묶은 줄이 너무 많습니다(${lineNums.length}줄). 줄을 나눠 두 장으로 요청해 주세요.`, "error"));
  }

  const company = existing?.com_name ?? lines[lines.length - 1]?.quo_company ?? "";
  const lineCompany = [...new Set(lines.map((l) => (l.quo_company ?? "").trim()))];
  // 저장해 둔 요청서인데 줄의 업체가 그사이 바뀌었으면, 받을 곳도 새 업체 것으로 다시 고르게 한다
  const companyChanged = !!existing && paymentEditable(existing) && lineCompany.length === 1 && !!lineCompany[0] && lineCompany[0] !== (existing.com_name ?? "").trim();
  const payeeOf = companyChanged ? lineCompany[0] : company;
  if (!existing || companyChanged) await syncPartnerAccounts();
  const partners = (!existing || companyChanged) && payeeOf ? await partnersByCompany(payeeOf) : [];
  const accs = await partnerAccounts(partners.map((x) => x.num));
  // 은행·계좌번호·예금주가 모두 있는 등록 업체만 지급받을 곳이 된다
  const payees = partners
    .map((x) => ({ num: x.num, name: x.contact_name ?? "", phone: x.contact_phone || x.contact_hphone || "", bank: accs.get(x.num)?.bank ?? "", account: accs.get(x.num)?.account ?? "", holder: accs.get(x.num)?.holder ?? "" }))
    // 예전 한 칸을 기계가 나눈 값 가운데 「확인 필요」(번호가 둘이거나 나누기 애매한 것)는 사람이 업체 등록에서 확인·저장하기 전까지 쓰지 않는다
    .filter((x) => accountComplete(x) && Number(accs.get(x.num)?.sure ?? 0) === 1);
  const unsure = partners.some((x) => { const a = accs.get(x.num); return !!a && !a.sure && accountComplete({ bank: a.bank, account: a.account, holder: a.holder }); });
  if (!existing && !payees.length)
    redirect(withMsg(linesPage, unsure
      ? `업체 「${company}」의 계좌는 예전 자료를 자동으로 나눈 값이라 확인이 필요합니다. 「업체등록」에서 은행·계좌번호·예금주를 확인하고 저장한 뒤 다시 눌러 주세요.`
      : partners.length
      ? `업체 「${company}」의 은행·계좌번호·예금주 가운데 비어 있는 칸이 있어 페이먼트를 만들 수 없습니다. 「업체등록」에서 세 칸을 채운 뒤 다시 눌러 주세요.`
      : `「${company}」${josa(String(company), "은는")} 「업체등록」에 없는 업체라 페이먼트를 만들 수 없습니다. 업체등록에서 은행·계좌번호·예금주와 함께 등록한 뒤 다시 눌러 주세요.`, "error"));
  // 같은 이름의 등록 업체가 여럿이어도 계좌가 모두 같으면 고를 필요가 없다
  const distinct = new Set(payees.map((x) => `${x.bank}|${x.account}|${x.holder}`)).size;
  const auto = distinct === 1 ? payees[0] : undefined;
  const acc = existing && !companyChanged ? await paymentAccount(existing.num, existing.pay_account) : { bank: auto?.bank ?? "", account: auto?.account ?? "", holder: auto?.holder ?? "", split: true };
  const writer = existing?.pay_wirteid ? await getMemberById(existing.pay_wirteid.trim()) : me;
  const [log, sign] = existing ? await Promise.all([approvalLog("payment", existing.num), signers(existing.num, { admin: yes(existing.REQ_ADMIN), ceo: yes(existing.REQ_CEO) })]) : [[], { admin: "", ceo: "" }];
  // 옛 자료에는 팀장 이름이 비어 있는 승인 건이 있어, 그때는 결재 팀장 계정의 이름을 보여 준다
  const leaderId = (existing?.REQ_MANAGER_ID ?? "").trim();
  const leaderName = existing?.REQ_MANAGER_NAME?.trim() || (leaderId ? (await getMemberById(leaderId))?.neo_name ?? leaderId : "");
  const mine = !existing || (existing.pay_wirteid ?? "").trim() === me.neo_id || isMgmt(me);
  const editable = paymentEditable(existing ?? null) && mine;
  const requestable = editable && (!existing || paymentRequestable(existing));
  const sumExpect = lines.reduce((s, l) => s + Number(l.quo_expect ?? 0), 0);
  const sumExec = execSum(lines);
  const v = {
    pay_money: existing?.pay_money ?? (sumExec ? String(sumExec) : ""),
    tax: "",
    pay_name: (companyChanged ? undefined : existing?.pay_name) ?? auto?.name ?? "",
    pay_phone: (companyChanged ? undefined : existing?.pay_phone) ?? auto?.phone ?? "",
    pay_date: toIso(existing?.pay_date),
    pay_account: existing?.pay_account ?? auto?.account ?? "",
    remark: existing?.remark ?? "",
  };
  const oddDate = !!existing?.pay_date?.trim() && !v.pay_date;
  const back = existing ? `/payments/request?num=${existing.num}` : "";
  const status = (existing?.PAY_STATUS ?? "").trim();
  const approved = !!existing && (yes(existing.REQ_MANAGER) || yes(existing.REQ_ADMIN) || yes(existing.REQ_CEO));
  const rejected = status === "R" && !approved;
  const lastReject = [...log].reverse().find((l) => l.reason && ["leaderReject", "adminReject", "ceoReset"].includes(l.action));
  // 세금 구분대로 계산한 금액과 비교한다 (부가세 건을 실행가 합계와 바로 비교하면 늘 다르다고 나왔다)
  const { taxOptions, taxRules, taxRulesBroken, payDateReasons, rejectReasons } = await getSettings();
  const dateReason = existing ? await dateReasonOf(existing.num) : "";
  // 지급예정일: 관리팀이 승인하면서 적는다. 담당자는 보기만 한다
  const due = existing ? await dueOf(existing.num) : "";
  const adminTeam = isAdminTeam(me);
  // 세금 식을 바꾸기 전에 올린 페이먼트는 그때 식으로 적어 둔 금액과 견준다 (줄의 실행가가 그대로일 때만)
  const frozenPay = existing ? frozenPayOf((await frozenCalcs([existing.num])).get(existing.num), sumExec) : null;
  const expectedPay = frozenPay ?? taxCalcBy(taxRules, existing?.tax, sumExec).pay;
  // 저장할 때 확정한 공급가·세액이 있으면 화면과 인쇄본이 그 값을 쓴다
  const fixed = existing ? await paymentAmount(existing.num) : undefined;
  const supply = fixed ? Number(fixed.supply) : sumExec;
  // 저장한 뒤에 줄의 실행가가 바뀌었으면, 고칠 수 있는 사람에게는 금액 칸을 새 실행가로 다시 계산해 채운다 (인쇄본은 저장된 금액 그대로)
  const form = requestAmounts({ exists: !!existing, editable, payMoney: existing?.pay_money ?? null, fixed, sumExec, expectedPay });
  // 옛 요청서(확정 값 없음)의 인쇄 세액은 지급 금액과 공급가(실행가 합계)의 차이로 보여 준다(세금 구분이 있고 두 금액이 모두 있을 때만)
  const printPay = existing ? toInt(existing.pay_money) : 0;
  const printTax = fixed
    ? (Number(fixed.tax_amount) ? won(Number(fixed.tax_amount)) : "")
    : existing && (existing.tax || "없음") !== "없음" && sumExec > 0 && printPay > 0 && printPay !== sumExec ? won(Math.abs(printPay - sumExec)) : "";
  // 저장된 지급 금액이 실행가(세금 포함)와 다르면 결재자가 알 수 있게 보여 준다 (표시만 하고 승인은 그대로 받는다)
  const gap = existing && !form.refill && lines.length === lineNums.length ? payGap(taxRules, existing.tax, sumExec, existing.pay_money, frozenPay) : 0;
  // 받을 계좌가 업체 등록 계좌와 다르면 결재자가 알 수 있게 크게 보여 준다 (표시만 하고 승인은 막지 않는다)
  const regCheck = existing && accountComplete(acc) ? await registeredAccountCheck(company, acc) : undefined;
  const companyDiffers = !!existing && (lineCompany.length !== 1 || lineCompany[0] !== (existing.com_name ?? "").trim());
  // 목록에서 뺀 옛 구분이 적힌 요청서는 그 값을 그대로 보여 준다
  // 새 요청서는 설정 목록의 첫 구분이 기본값이고, 설정에 없는 이름은 나오지 않는다(설정에서 「없음」을 지우면 여기서도 사라진다).
  // 옛 요청서에 세금 구분이 비어 있으면 예전처럼 「없음」으로 본다.
  v.tax = existing ? existing.tax?.trim() || "없음" : taxOptions[0] ?? "";
  const taxes = taxOptions.includes(v.tax) ? taxOptions : [...taxOptions, v.tax];

  return (
    <div className={existing ? "report has-print m-page" : "report m-page"}>
      {existing && (
        <PaymentPrint
          no={existing.num} registered={showDate(existing.app_date)} client={p.client_kor ?? ""} project={p.project_name ?? ""} eventDate={showDates(p.project_date)} place={p.project_place ?? ""}
          company={company} writer={writer?.neo_name ?? existing.pay_wirteid ?? ""}
          supply={won(supply)} tax={existing.tax || "없음"} taxAmount={printTax} pay={won(printPay)} payDate={showDate(existing.pay_date)} payDateReason={dateReason}
          bank={acc.bank} account={acc.account || (existing.pay_account ?? "")} holder={acc.holder} contact={existing.pay_name ?? ""} phone={existing.pay_phone ?? ""}
          lines={lines.map((l) => ({ num: l.num, name: `${l.cate1_name ?? ""} / ${l.cate2_name ?? ""}`, price: won(l.quo_price ?? 0), qty: won(l.quo_soo ?? 0), day: won(l.quo_day ?? 0), expect: won(l.quo_expect ?? 0), execute: won(l.quo_execute ?? 0) }))}
          sumExpect={won(sumExpect)} sumExecute={won(sumExec)} remark={existing.remark ?? ""}
          signs={[
            { title: "담당", name: writer?.neo_name ?? existing.pay_wirteid ?? "", state: status === "Y" || approved ? "요청" : rejected ? "반려됨" : "요청 전" },
            { title: "팀장", name: yes(existing.REQ_MANAGER) ? leaderName : "", state: yes(existing.REQ_MANAGER) ? "승인" : "" },
            { title: "관리팀", name: yes(existing.REQ_ADMIN) ? sign.admin : "", state: yes(existing.REQ_ADMIN) ? "승인" : "" },
            { title: "대표", name: yes(existing.REQ_CEO) ? sign.ceo : "", state: yes(existing.REQ_CEO) ? "승인" : "" },
          ]}
        />
      )}
      <div className="head noprint">
        <h1>페이먼트 {existing ? <small className="muted">P.NO {existing.num}</small> : <small className="muted">새로 쓰기</small>}</h1>
        <div className="row-actions">
          {/* 인쇄 문서는 저장된 요청서로 만든다. 저장 전에는 입력 칸이 그대로 찍히므로 단추를 보이지 않는다 */}
          {existing && <PrintButton />}
          <Link className="btn pop-hide" href={linesPage}>실행가·페이먼트 등록</Link>
          <ListLink className="btn pop-hide" base="/payments">페이먼트 목록</ListLink>
          <PopClose />
        </div>
      </div>
      <h1 className="printonly c">페이먼트{existing ? ` (P.NO ${existing.num})` : ""}</h1>
      <Flash q={q} />
      {rejected && lastReject && (
        <div className="flash error" role="alert">반려됨 · {lastReject.actor_name} · {showStamp(lastReject.created_at)}<br />사유: {lastReject.reason}<br />내용을 고친 뒤 「저장하고 승인요청」을 누르면 다시 결재가 시작됩니다.</div>
      )}
      {existing && editable && (form.refill || companyDiffers) && (
        <div className="flash error noprint" role="alert">
          {form.refill && <>줄의 실행가가 바뀌어 금액 칸을 새 실행가 합계({won(sumExec)})로 다시 계산해 채웠습니다. 지급 금액 {won(toInt(existing.pay_money))} → {won(expectedPay)}. 아직 저장 전입니다. 금액을 확인하고 {requestable ? "「저장하고 승인요청」(또는 「저장만」)" : "「저장」"}을 눌러야 바뀐 금액으로 올라갑니다.<br /></>}
          {companyDiffers && <>줄의 업체명({lineCompany.join(", ") || "없음"})이 이 페이먼트의 업체({existing.com_name})와 다릅니다. 저장하면 줄의 업체명으로 맞춰집니다.{companyChanged ? (payees.length ? " 받을 곳(담당자·은행·계좌번호·예금주)을 새 업체 것으로 바꿔 두었으니 확인하고 저장해 주세요." : " 새 업체가 「업체등록」에 없거나 계좌가 비어 있어 받을 곳을 비워 두었습니다. 업체등록을 먼저 채워 주세요.") : ""}</>}
        </div>
      )}
      <dl className="meta">
        <dt>클라이언트</dt><dd>{p.client_kor}</dd>
        <dt>행사명</dt><dd>{p.project_name}</dd>
        <dt>행사일</dt><dd>{showDates(p.project_date)}</dd>
        <dt>장소</dt><dd>{p.project_place}</dd>
        <dt>업체</dt><dd>{company}</dd>
        <dt>등록자</dt><dd>{writer?.neo_name ?? existing?.pay_wirteid}</dd>
        {existing && <><dt>등록일</dt><dd>{showDate(existing.app_date)}</dd></>}
        {existing && due && <><dt>지급예정일</dt><dd>{showDate(due)}</dd></>}
      </dl>
      <table className="tbl-cyan m-lines">
        <thead><tr><th>번호</th><th>항목</th><th className="n">단가</th><th className="n">수량</th><th className="n">일</th><th className="n">견적가</th><th className="n">실행가</th></tr></thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.num}><td className="m-hide">{l.num}</td><td className="m-title">{l.cate1_name} / {l.cate2_name}</td><td className="n" data-l="단가">{won(l.quo_price ?? 0)}</td><td className="n" data-l="수량">{won(l.quo_soo ?? 0)}</td><td className="n" data-l="일">{won(l.quo_day ?? 0)}</td><td className="n" data-l="견적가">{won(l.quo_expect ?? 0)}</td><td className="n" data-l="실행가">{won(l.quo_execute ?? 0)}</td></tr>
          ))}
          {existing && lines.length !== lineNums.length && <tr><td colSpan={7} className="c error m-title">이 페이먼트에 묶인 줄 가운데 지워진 줄이 있습니다. 페이먼트를 삭제하고 다시 만들어 주세요.</td></tr>}
        </tbody>
        <tfoot><tr className="total"><td colSpan={5} className="m-title">합계</td><td className="n" data-l="견적가">{won(sumExpect)}</td><td className="n" data-l="실행가">{won(sumExec)}</td></tr></tfoot>
      </table>

      {regCheck && !regCheck.same && (
        <p className="pay-gap noprint" role="alert">
          <span className="chip danger">등록 계좌와 다름</span> 받을 계좌 {acc.bank} {acc.account} {acc.holder}
          {regCheck.registered.length
            ? <> · 업체 등록 계좌: {regCheck.registered.map((a) => `${a.bank} ${a.account} ${a.holder}`.trim()).join(" / ")}</>
            : <> · 「{company}」{josa(String(company), "은는")} 업체 등록에 계좌가 없습니다</>}
        </p>
      )}
      {gap !== 0 && (
        <p className="pay-gap noprint" role="note"><span className="chip danger">실행가와 다름</span> 지급 금액 {won(printPay)} · 실행가 기준 {won(expectedPay)} · 차액 {signedAmount(gap)}</p>
      )}
      <form action={savePaymentAction} className="panel form-grid">
        <input type="hidden" name="num" value={existing?.num ?? ""} />
        <input type="hidden" name="pro_num" value={p.pro_num} />
        {existing ? <input type="hidden" name="_ver" value={verOf(existing, PAYMENT_VER)} /> : <Once />}
        {!existing && lineNums.map((n) => <input key={n} type="hidden" name="line" value={n} />)}
        {/* 금액 칸을 채울 때 본 줄 실행가 합계. 저장할 때 그사이 줄이 바뀌었는지 가린다 */}
        <input type="hidden" name="_line_sum" value={sumExec} />
        <fieldset disabled={!editable} className="wide fields">
          {taxRulesBroken && <p className="wide error" role="alert">시스템 설정의 세금 구분을 읽지 못해 기본 세율로 계산하고 있습니다({taxRulesBroken}). 금액을 확인하고, 관리팀에 「시스템 설정 → 페이먼트」를 다시 저장해 달라고 알려 주세요.</p>}
          <TaxMoney supply={form.supply} amount={form.amount} tax={v.tax} pay={form.pay} options={taxes} rules={taxRules} />
          {existing && editable && !accountComplete(acc) && <p className="wide error">은행·계좌번호·예금주 가운데 비어 있는 칸이 있습니다. 예전 계좌 칸 「{existing.pay_account}」을 보고 채워 주세요. 세 칸이 다 있어야 저장됩니다.</p>}
          <PayeeFields name={v.pay_name} phone={v.pay_phone} bank={acc.bank} account={acc.account} holder={acc.holder} choices={distinct > 1 ? payees : []} />
          <PayDateReason date={v.pay_date} reason={dateReason} options={payDateReasons} lenient={!!existing && !dateReason && !!v.pay_date}
            oddNote={oddDate ? `저장된 값 「${existing?.pay_date}」${josa(String(existing?.pay_date), "을를")} 날짜로 읽을 수 없습니다. 다시 골라 주세요.` : undefined} />
          <span className="gap" />
          <label className="wide">세부사항 *<textarea name="pay_remark" defaultValue={v.remark} required rows={4} maxLength={2000} placeholder="무엇에 대한 지급인지 적어 주세요 (예: 무대 설치 2일, 인력 4명)" /></label>
        </fieldset>
        {editable && (
          <div className="wide actions noprint">
            {requestable ? (
              <>
                <ConfirmButton message="저장하고 승인요청 하시겠습니까?" className="btn primary" name="intent" value="request">저장하고 승인요청</ConfirmButton>
                <button className="btn" type="submit" name="intent" value="save">저장만 (임시저장)</button>
              </>
            ) : (
              <button className="btn primary" type="submit" name="intent" value="save">저장</button>
            )}
          </div>
        )}
      </form>

      {existing && (
        <div className="panel">
          <h2>결재</h2>
          <table className="sign">
            <thead><tr><th>담당</th><th>팀장</th><th>관리팀</th><th>대표</th></tr></thead>
            <tbody><tr>
              <td>{writer?.neo_name ?? existing.pay_wirteid}<br />{status === "Y" || approved ? "요청" : rejected ? "반려됨" : "요청 전"}</td>
              <td>{yes(existing.REQ_MANAGER) ? <>{leaderName}<br />승인</> : "-"}</td>
              <td>{yes(existing.REQ_ADMIN) ? <>{sign.admin}<br />승인</> : "-"}</td>
              <td>{yes(existing.REQ_CEO) ? <>{sign.ceo}<br />승인</> : "-"}</td>
            </tr></tbody>
          </table>
          <div className="row-actions noprint">
            <PaymentButtons me={me} p={existing} back={back} reasons={rejectReasons} dueDefault={adminTeam ? due || toIso(existing.pay_date) : undefined} dueSaved={!!due} />
            {paymentDueEditable(me, existing) && !paymentActions(me, existing).includes("adminApprove") && (
              <form action={savePayDue} className="due-edit">
                <input type="hidden" name="num" value={existing.num} />
                <input type="hidden" name="back" value={back} />
                <label>지급예정일 <input type="date" name="due_date" defaultValue={due} min="1990-01-01" max="2100-12-31" /></label>
                <button className="btn small" type="submit">지급예정일 저장</button>
              </form>
            )}
          </div>
          {log.length > 0 && (
            <ul className="log">
              {log.map((l, i) => <li key={i}>{showStamp(l.created_at)} · {l.actor_name} · {ACTION[l.action] ?? l.action}{l.reason ? ` · 사유: ${l.reason}` : ""}</li>)}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
