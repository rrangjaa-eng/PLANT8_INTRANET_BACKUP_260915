import { logoOf } from "@/lib/siteLogo";
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { PAYMENT_HIDDEN, projectFor, projectOfPayment } from "@/lib/guards";
import { idOf, sp, withMsg } from "@/lib/form";
import { won } from "@/lib/money";
import { verOf } from "@/lib/action";
import { projectDateText, showDate, showStamp, toIso } from "@/lib/dates";
import { canSeeProject, isAdminTeam, isCeo, nameKey, type Member } from "@/lib/roles";
import { AUTO_PASS_LABEL, CEO_OWN_LABEL, CEO_OWN_REQUEST, duePrefill, groupPickProblem, isRejectAction, noLeaderText, paymentStuckNoLeader, lastRejectOf, linkedExecSum, OLD_INTRANET_ACTION, OLD_INTRANET_LABEL, PAYMENT_ACTION_LABEL, paymentStage, lineTotals, paymentActions, paymentDueEditable, paymentEditable, paymentRequestable, payoutPassed, payoutPassedText, toInt } from "@/lib/rules";
import { yes } from "@/lib/flags";
import { dueSeenOf } from "@/lib/round";
import { TaxMoney } from "@/components/TaxMoney";
import { taxCalcBy, taxNameOf } from "@/lib/taxFormula";
import { payGap, payNotes, requestAmounts, savedAmounts, UNKNOWN } from "@/lib/payAmount";
import { nowFormulaPay, nowFormulaText } from "@/lib/oddValues";
import { PayDateReason } from "@/components/PayDateReason";
import { readPayment } from "@/lib/repo/paymentRead";
import { shownAccount, UNSURE_ACCOUNT } from "@/lib/bankAccount";
import { companyNowOf } from "@/lib/repo/paymentPartner";
import { accountComplete, payeesOf, payeesVer, registeredAccountCheck } from "@/lib/repo/accounts";
import { getLine, getLines } from "@/lib/repo/lines";
import { accountEdits, dueChanges, SIGN } from "@/lib/repo/paymentSigns";
import { CopyButton } from "@/components/CopyButton";
import { DueMoved } from "@/components/PayCells";
import { canSeePayment, canWritePayment, execSum, frozenPayOf, nextAwaiting, PAYMENT_VER, signDates } from "@/lib/repo/payments";
import { filesOfDraft, partyOf } from "@/lib/repo/paymentFiles";
import { getMemberById, personNames } from "@/lib/repo/members";
import { Flash } from "@/components/Flash";
import { SyncDropNote } from "@/components/SyncDropNote";
import { payDropFix } from "@/lib/syncDrop";
import { LastEdit } from "@/components/LastEdit";
import { PaymentButtons } from "@/components/PaymentButtons";
import { PrintButton, PrintUnsaved, UnsavedPage } from "@/components/PrintButton";
import { PrintSeen } from "@/components/PrintSeen";
import { personName } from "@/lib/personName";
import { PaymentPrint } from "@/components/PaymentPrint";
import { Sign } from "@/components/Sign";
import { PopClose, PopIdentity } from "@/components/Pop";
import { ConfirmButton } from "@/components/Confirm";
import { PayDueField } from "@/components/PayDueField";
import { dueKeep } from "@/lib/keepForm";
import { PayeeFields } from "@/components/PayeeFields";
import { Once } from "@/components/Once";
import { snapshot } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { taxSaveBlock, type Settings } from "@/lib/settingsRules";
import { newRequestStop } from "../newRequest";
import { notePaymentPrint, savePayDue, savePaymentAction } from "../actions";
import { josa } from "@/lib/josa";
import { ACCOUNT_DIFF } from "@/components/AccountDiff";
import { ListLink } from "@/components/ListLink";
import { ActionForm } from "@/components/ActionForm";
import { FilesMoved } from "@/components/FilesMoved";
import { FilesHold } from "@/components/FilesHold";
import { PayFiles } from "@/components/PayFiles";
import { FieldName } from "@/components/FieldName";
import { JumpDown } from "@/components/JumpDown";
import { SumBand } from "@/components/SumBand";
import { orDash } from "@/components/Dash";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "페이먼트" };

/** 결재 기록 이름: 승인요청 + 결재 동작 이름표(rules.ts 한 곳) */
const ACTION: Record<string, string> = { request: "승인요청", ...PAYMENT_ACTION_LABEL, ...AUTO_PASS_LABEL, [CEO_OWN_REQUEST]: CEO_OWN_LABEL, [OLD_INTRANET_ACTION]: OLD_INTRANET_LABEL };


type Query = Record<string, string | string[] | undefined>;

/**
 * 지급요청서 (옛 preview/paymentwrite 팝업). 읽는 것 전부를 한 시점으로 읽는다(db.snapshot): 따로 읽으면 여는 사이 끝난 저장이 끼어
 * 옛 금액과 새 계좌가 한 장에 섞여 그대로 인쇄됐다(점검 15). 설정은 몇 초 묵은 값을 여럿이 나눠 쓰므로 먼저 따로 읽는다.
 */
export default async function PaymentRequestPage({ searchParams }: { searchParams: Promise<Query> }) {
  const me = await requireUser();
  const raw = await searchParams;
  const st = await getSettings();
  return snapshot(() => requestView(me, raw, st));
}

async function requestView(me: Member, raw: Query, st: Settings) {
  const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  // 안내는 우리 서버가 서명한 것만 보인다(다른 화면과 같은 lib/form.sp). line 은 여러 번 올 수 있어 raw 로 읽는다
  const q = sp(raw);
  const payNum = idOf(first(raw.num));
  const got = await readPayment(payNum);
  const existing = got?.p;
  if (first(raw.num) && !existing) redirect(withMsg("/payments", "페이먼트를 찾을 수 없습니다. 이미 삭제되었을 수 있습니다.", "error"));
  if (existing && !canSeePayment(me, existing)) redirect(withMsg("/payments", PAYMENT_HIDDEN, "error"));
  const p = existing ? await projectOfPayment(me, existing, got.project) : await projectFor(me, idOf(first(raw.pro_num)) || Number((await getLine(idOf(first(raw.line))))?.pro_num)); // 「다음 항목 올리기」(lib/afterSave)는 항목 번호만 보낸다
  const proNum = p.pro_num;
  const linesPage = `/projects/${proNum}/lines`;
  const lineNums = existing
    ? existing.line_nums
    : [...new Set((Array.isArray(raw.line) ? raw.line : [raw.line ?? ""]).map(idOf).filter((n) => n > 0))];
  // 이미 있는 페이먼트는 묶인 번호가 없어도 연다: 돌려보내면 결재자는 까닭을 볼 수 없고 등록자는 삭제할 수 없다
  if (!existing && !lineNums.length) redirect(withMsg(linesPage, "페이먼트로 올릴 항목을 선택해 주세요. 항목 왼쪽의 선택 칸을 체크한 뒤 「그룹페이먼트」를 누르거나, 항목 오른쪽의 「페이먼트등록」을 누릅니다.", "error"));
  const lines = got?.lines ?? (await getLines(proNum, lineNums));

  if (!existing) {
    // 새로 쓸 수 없는 경우는 빈 요청서를 보여 주지 않고 돌려보내 까닭을 알려 준다(저장과 같은 규칙)
    const stop = await newRequestStop({ me, project: p, proNum, lineNums, lines, typed: !!q.error });
    if (stop) redirect(stop);
  }

  const company = existing?.com_name ?? lines[lines.length - 1]?.quo_company ?? "";
  // 계좌를 견줄 업체: 업체명을 바꾼 뒤에도 번호로 이은 지금 이름으로 찾는다(목록·결재 대기와 같다). 적힌 이름은 요청서에 그대로 보인다
  const coNow = existing ? await companyNowOf(existing) : company;
  const mine = !existing || canWritePayment(me, existing);
  const editable = paymentEditable(existing ?? null) && mine;
  const lineCompany = [...new Set(lines.map((l) => (l.quo_company ?? "").trim()))];
  // 저장해 둔 요청서인데 줄의 업체가 그사이 바뀌었으면, 받을 곳도 새 업체 것으로 다시 고르게 한다. 고칠 수 없는 사람(결재자)에게는 저장된 그대로 보인다
  const companyChanged = !!existing && editable && lineCompany.length === 1 && !!lineCompany[0] && lineCompany[0] !== (existing.com_name ?? "").trim();
  const payeeOf = companyChanged ? lineCompany[0] : company;
  // 입금 계좌 규칙은 repo/accounts.payeesOf 하나(저장할 때 서버도 같은 함수로 다시 확인한다)
  const { payees, problem: noPayee } = !existing || companyChanged ? await payeesOf(payeeOf) : { payees: [], problem: null };
  // 같은 이름의 등록 업체가 여럿이어도 계좌가 모두 같으면 고를 필요가 없다
  const distinct = new Set(payees.map((x) => `${x.bank}|${x.account}|${x.holder}`)).size;
  const auto = distinct === 1 ? payees[0] : undefined;
  // 저장된 입금 계좌(업체 이름·계좌). 인쇄본은 늘 이것 하나만 쓴다: 업체가 바뀐 저장 전 화면에서 인쇄해도 「옛 업체 이름 + 새 업체 계좌」가 섞이지 않게
  const savedAcc = got?.account;
  // 보이는 입금 계좌는 모두 이것(확실하지 않으면 원문). savedAcc 의 나눈 값은 견주는 데만 쓴다
  const showAcc = savedAcc && shownAccount(savedAcc);
  // 입력 칸의 입금 계좌: 업체가 바뀌었으면 새 업체(payeeOf)의 등록 계좌, 아니면 저장된 것
  const acc = savedAcc && !companyChanged ? savedAcc : { bank: auto?.bank ?? "", account: auto?.account ?? "", holder: auto?.holder ?? "", sure: true, raw: "" };
  // 등록자: 새로 쓰면 나, 저장된 요청서는 등록자 칸의 사람. 등록자 칸이 빈 옛 요청서를 여는 사람으로 채우지 않는다
  const writerId = (existing?.pay_wirteid ?? "").trim();
  const writer = !existing ? me : writerId ? await getMemberById(writerId) : undefined;
  // 이름이 빈칸이거나 계정이 없어졌으면 직원 이름 규칙(personNames)이 정한 말로 보인다
  const writerName = !existing ? personName(me.neo_name, me.neo_id) : writerId ? personName(writer?.neo_name, "") || (await personNames([writerId])).get(nameKey(writerId))!.name : "(등록자 기록 없음)";
  const log = got?.log ?? [];
  const sign = got?.signs ?? { leader: "", admin: "", ceo: "" };
  const requestable = editable && (!existing || paymentRequestable(existing));
  const sumExpect = lineTotals(lines).expect;
  // sumExec: 화면 표에 보이는 줄의 합계. linked: 묶인 줄 전부의 합계(지워진 줄이 있으면 null, rules.linkedExecSum — 목록과 같은 규칙).
  // 저장한 금액과 견주는 것(다시 채우기·차이·적어 둔 금액·옛 세액)은 linked 로만 한다: 남은 줄로 견주면 금액이 틀려 보인다
  const sumExec = execSum(lines);
  const linked = existing ? linkedExecSum(existing, lines) : sumExec;
  const v = {
    pay_money: existing?.pay_money ?? (sumExec ? String(sumExec) : ""),
    tax: "",
    pay_name: (companyChanged ? undefined : existing?.pay_name) ?? auto?.name ?? "",
    pay_phone: (companyChanged ? undefined : existing?.pay_phone) ?? auto?.phone ?? "",
    pay_date: toIso(existing?.pay_date),
    pay_account: existing?.pay_account ?? auto?.account ?? "",
    remark: existing?.remark ?? "",
  };
  const oddDate = v.pay_date ? "" : (existing?.pay_date ?? "").trim();
  const back = existing ? `/payments/request?num=${existing.num}` : "";
  // 담당 칸·반려 안내는 목록 결재 칸과 같은 단계 판단(rules.ts paymentStage)을 쓴다
  const stage = existing ? paymentStage(existing) : "notRequested";
  const rejected = stage === "rejected";
  const writerState = stage === "rejected" ? "반려됨" : stage === "notRequested" ? "요청 전" : "요청";
  // 결재란 한 벌: 화면 결재 칸과 인쇄본이 같은 배열을 그린다. at 이 있는 칸은 도장(components/Sign)
  const at = signDates(sign, log, writerId);
  const signs = [
    { title: "담당", name: writerName, state: writerState, at: stage === "rejected" || stage === "notRequested" ? "" : at.writer },
    { title: "팀장", name: sign.leader, state: sign.leader ? "승인" : "", at: at.leader },
    { title: "관리팀", name: sign.admin, state: sign.admin ? "승인" : "", at: at.admin },
    { title: "대표", name: sign.ceo, state: sign.ceo ? "승인" : "", at: at.ceo },
  ];
  const lastReject = lastRejectOf(log);
  // 세금 구분대로 계산한 금액과 비교한다 (부가세 건을 실행가 합계와 바로 비교하면 늘 다르다고 나왔다)
  const { taxOptions, taxRules, payDateReasons, rejectReasons } = st;
  // 세금 구분을 읽지 못하면 저장 단추를 감추고 까닭을 보인다(서버도 같은 함수로 막는다)
  const taxBlocked = taxSaveBlock(st);
  const dateReason = got?.dateReason ?? "";
  const files = got?.files ?? (await filesOfDraft(me, proNum, lineNums));
  // 지급예정일: 관리팀이 승인하면서 적는다. 담당자는 보기만 한다
  const due = got?.due ?? "";
  const adminTeam = isAdminTeam(me);
  // 세금 식을 바꾸기 전에 올린 페이먼트는 그때 식으로 적어 둔 금액과 견준다 (줄의 실행가가 그대로일 때만)
  const frozenPay = existing ? frozenPayOf(got?.frozen, linked) : null;
  const expectedPay = frozenPay ?? taxCalcBy(taxRules, existing?.tax, linked ?? sumExec).pay;
  // 저장할 때 확정한 공급가·세액이 있으면 화면과 인쇄본이 그 값을 쓴다
  const fixed = got?.amount;
  const { supply, taxAmount: printTax, pay: printPay, known } = savedAmounts({ rules: taxRules, tax: existing?.tax ?? null, payMoney: existing?.pay_money ?? null, fixed, sumExec, linked });
  // 세금 계산식이 바뀐 뒤의 금액(결재 중이거나 다시 연 임시저장). 금액은 바꾸지 않고 알리기만 한다
  const nowPay = existing ? nowFormulaPay({ rules: taxRules, tax: existing.tax, supply: fixed?.supply, pay: toInt(existing.pay_money), done: yes(existing.REQ_CEO) }) : null;
  // 저장한 뒤에 줄의 실행가가 바뀌었으면, 고칠 수 있는 사람에게는 금액 칸을 새 실행가로 다시 계산해 채운다 (인쇄본은 저장된 금액 그대로)
  const form = requestAmounts({ exists: !!existing, editable, payMoney: existing?.pay_money ?? null, fixed, sumExec: linked, expectedPay });
  // 저장된 지급 금액이 실행가(세금 포함)와 다르면 결재자가 알 수 있게 보여 준다 (표시만 하고 승인은 그대로 받는다)
  const gap = existing && !form.refill && linked !== null ? payGap(taxRules, existing.tax, linked, existing.pay_money, frozenPay) : 0;
  const notes = existing ? payNotes({ changed: form.changed, refill: form.refill, sumExec: linked, pay: printPay, expectedPay, gap }) : [];
  // 입금 계좌가 업체 등록 계좌와 다르면 결재자가 알 수 있게 크게 보여 준다 (표시만 하고 승인은 막지 않는다)
  // 승인·이체는 저장된 요청서로 하므로 저장된 업체와 저장된 계좌를 짝지어 견준다(업체가 바뀐 화면에서도 새 업체와 옛 계좌를 섞지 않는다)
  const regCheck = savedAcc && accountComplete(savedAcc) ? await registeredAccountCheck(coNow, savedAcc) : undefined;
  const regDiff = regCheck?.match === "differs" || regCheck?.match === "holder" ? regCheck.match : undefined;
  // 결재자에게 보이는 표시: 업체 계좌가 최근 바뀜, 반려 뒤 바뀐 것. 보이기만 하고 승인을 막지 않는다
  // 업체가 바뀐 화면은 새로 채운 업체(payeeOf)의 계좌가 바뀐 것도 따로 보인다
  const payCompanies = [...new Set([coNow, ...(companyChanged ? [payeeOf] : [])].map((x) => x.trim()))];
  const [edits, changed, movedDue, next] = existing
    ? await Promise.all([accountEdits(payCompanies), stage === "open" ? got!.changed : null, dueChanges([existing]), nextAwaiting(existing.num, me)])
    : [null, null, null, null];
  const canDecide = !!existing && paymentActions(me, existing).some((a) => a.endsWith("Approve"));
  /** 이 화면에서 지금 할 일이 있는 아래 자리 */
  const go = canDecide ? { to: "pay-sign", text: "결재" } : editable ? { to: "pay-files", text: "증빙·저장" } : undefined;
  const companyDiffers = !!existing && (lineCompany.length !== 1 || lineCompany[0] !== (existing.com_name ?? "").trim());
  // 지금 견적 줄의 업체가 저장된 업체와 다르다(줄이 모두 지워진 것은 따로 알린다)
  const lineMoved = companyDiffers && lines.length > 0;
  // 업체가 달라졌을 때의 안내: 저장이 받는 경우(업체 하나, savePayment 와 같은 groupPickProblem·payeesOf)와 거절하는 경우를 나눠 말한다
  const pickProblem = companyDiffers ? groupPickProblem(lines.map((l) => l.quo_company)) : "";
  const companyNote = `항목의 업체명(${lineCompany.map((c) => c || "미입력").join(", ") || "없음"})이 이 페이먼트의 업체(${existing?.com_name ?? ""})와 다릅니다. ` +
    (pickProblem ? `현재 상태로는 저장되지 않습니다. ${lines.length ? pickProblem : "묶인 항목이 모두 삭제되었습니다."}`
    : (noPayee ? `현재 상태로는 저장되지 않습니다. ${noPayee}`
      : `저장하면 항목의 업체명으로 맞춰집니다. ${auto ? "담당자·입금 계좌(은행·계좌번호·예금주)를 새 업체 것으로 바꿔 두었으니 확인하고 저장해 주세요." : `「${payeeOf}」 이름으로 등록된 계좌가 ${distinct}개라 담당자·입금 계좌를 비워 두었습니다. 아래에서 지급할 곳을 선택해 주세요.`}`)
      + " 인쇄는 저장한 뒤에 할 수 있습니다.");
  // 묶인 항목이 지워진 페이먼트는 저장할 길이 없어 저장 단추를 끈다(까닭은 위 안내와 항목 표에 보인다).
  // 업체명이 달라진 것은 끄지 않는다: 다른 창에서 항목이나 업체 등록을 고치면 저장되는데, 이 창은 그것을 몰라 꺼진 채로 남는다
  const saveOff = !!existing && !!Number(existing.lines_gone);
  const goneText = lineNums.length ? "이 페이먼트에 묶인 항목 가운데 삭제된 항목이 있습니다." : "이 페이먼트에 묶인 항목이 없습니다.";
  // 목록에서 뺀 옛 구분이 적힌 요청서는 그 값을 그대로 보여 준다
  // 새 요청서는 비워 두고 직접 고른다(사용자 결정 2027-01-01): 첫 구분이 미리 들어 있으면 고르지 않은 것을 알 수 없다. 설정에 없는 이름은 나오지 않는다.
  // 옛 요청서에 세금 구분이 비어 있으면 예전처럼 「없음」으로 본다.
  v.tax = existing ? taxNameOf(existing.tax) : "";
  const taxes = !v.tax || taxOptions.includes(v.tax) ? taxOptions : [...taxOptions, v.tax];

  return (
    // key: 「다음 결재 건」처럼 주소의 번호만 바뀌면 화면이 칸을 그대로 두어 앞 건의 금액·계좌가 남는다. 건이나 채울 값이 바뀌면 칸을 새로 만든다
    <div key={existing ? `${existing.num}|${verOf(existing, PAYMENT_VER)}|${sumExec}|${payeeOf}` : `new|${proNum}|${lineNums.join(",")}`} className={existing ? "report has-print m-page" : "report m-page"}>
      {existing && showAcc && (
        <PaymentPrint
          no={existing.num} registered={showDate(existing.app_date)} client={p.client_kor ?? ""} project={p.project_name ?? ""} eventDate={projectDateText(p.project_date)} place={p.project_place ?? ""}
          company={company} writer={writerName}
          supply={known.supply ? won(supply) : UNKNOWN} tax={taxNameOf(existing.tax)} taxAmount={known.tax ? printTax : UNKNOWN} pay={won(printPay)} payDate={showDate(existing.pay_date)} payDateReason={dateReason} dueDate={showDate(due)}
          bank={showAcc.bank} account={showAcc.account} accountNote={regDiff && ACCOUNT_DIFF[regDiff].label} holder={showAcc.holder} contact={existing.pay_name ?? ""} phone={existing.pay_phone ?? ""}
          lines={lines.map((l) => ({ num: l.num, name: `${l.cate1_name ?? ""} / ${l.cate2_name ?? ""}`, price: won(l.quo_price ?? 0), qty: won(l.quo_soo ?? 0), day: won(l.quo_day ?? 0), expect: won(l.quo_expect ?? 0), execute: won(l.quo_execute ?? 0) }))}
          sumExpect={won(sumExpect)} sumExecute={won(sumExec)} remark={existing.remark ?? ""}
          signs={signs} notes={saveOff ? [{ label: SIGN.gone, text: goneText }, ...notes] : notes} site={st.siteName} logo={logoOf(st)} printed={{ at: Date.now(), by: personName(me.neo_name, me.neo_id) }}
        />
      )}
      {existing && <PrintUnsaved />}
      {/* 줄의 실행가·업체가 바뀌어 금액·입금 계좌를 새로 채운 화면은 저장 전이다: 인쇄를 막는다 */}
      <UnsavedPage when={!!existing && (form.refill || companyChanged)} />
      <div className="head pay-head noprint">
        <h1>페이먼트 {existing ? <small className="muted">P.NO {existing.num}</small> : <small className="muted">등록</small>}</h1>
        {existing && go && <JumpDown {...go} />}
        {existing && (await LastEdit({ of: "payment", num: existing.num }))}
        <div className="row-actions">
          {next && <Link className={canDecide ? "btn" : "btn primary"} href={`/payments/request?num=${next.num}`}>다음 결재 건 (<span className="pc-only">대기 기간이 긴 순, </span>{next.left}건)</Link>}
          {/* 인쇄 문서는 저장된 요청서로 만든다. 새로 쓰는 중에는 저장된 것이 없어 단추를 두지 않는다.
              칸을 고쳤거나 항목 실행가·업체가 바뀌어 다시 채운 화면은 「저장 뒤 인쇄」로 막힌다(→  lib/unsaved) */}
          {existing && <PrintButton />}
          {existing && <PrintSeen note={notePaymentPrint.bind(null, existing.num)} />}
          {canSeeProject(me, p) && <Link className="btn pop-hide" href={linesPage}>실행가·페이먼트 등록</Link>}
          <ListLink className="btn pop-hide" base="/payments">페이먼트 목록</ListLink>
          <PopClose />
        </div>
      </div>
      <h1 className="printonly c">페이먼트{existing ? ` (P.NO ${existing.num})` : ""}</h1>
      {/* 새 요청서도 실행가 화면이 그 항목을 여는 주소로: 「다음 항목 올리기」로 옮겨 온 창과 실행가 화면에서 연 창이 같은 창이 되게 */}
      {!existing && lineNums.length === 1 && <PopIdentity kind="pay" href={`/payments/request?pro_num=${proNum}&line=${lineNums[0]}`} />}
      {existing && <PopIdentity kind="pay" href={`/payments/request?num=${existing.num}`} />}
      {/* 금액은 저장된 지급 금액(인쇄본과 같은 값). 이동 링크는 지금 결재할 사람, 아니면 고칠 수 있는 사람에게만 보인다 */}
      {existing && (
        <SumBand label="지급 금액" amount={won(printPay)} facts={[{ label: "업체", value: orDash(company) }, { label: "지급예정일", value: orDash(showDate(due)) }]}
          go={go} />
      )}
      <Flash q={q} />
      {/* 스스로 DB 를 읽는 두 부품도 여기서 불러 같은 시점으로 읽는다(부품으로 두면 화면을 돌려준 뒤에 따로 읽는다) */}
      {existing && (await SyncDropNote({ refs: [{ tbl: "QUOTATION_PAYMENT", pk: existing.num, what: `이 페이먼트(P.NO ${existing.num})`, fix: payDropFix({ open: paymentEditable(existing), mine }) }] }))}
      {existing && <FilesMoved />}
      {rejected && lastReject && (
        <div className="flash error" role="alert">반려됨 · {lastReject.actor_name} · {showStamp(lastReject.created_at)}<br />사유: {lastReject.reason}</div>
      )}
      {existing && paymentStuckNoLeader(existing) && <div className="flash error noprint" role="alert">{noLeaderText(existing.approver_team, "stuck")}</div>}
      {existing && editable && (form.refill || companyDiffers) && (
        <div className="flash error noprint" role="alert">
          {form.refill && <>항목의 실행가가 바뀌어 금액 칸을 새 실행가 합계({won(sumExec)})로 다시 계산해 채웠습니다. 지급 금액 {won(toInt(existing.pay_money))} → {won(expectedPay)}. 아직 저장 전입니다. 금액을 확인하고 {requestable ? "「저장하고 승인요청」(또는 「저장만」)" : "「저장」"}을 눌러야 바뀐 금액으로 올라갑니다.<br /></>}
          {companyDiffers && companyNote}
        </div>
      )}
      <dl className="meta">
        <dt>클라이언트</dt><dd>{p.client_kor}</dd>
        <dt>행사명</dt><dd className="k">{p.project_name}</dd>
        <dt>행사일</dt><dd>{projectDateText(p.project_date)}</dd>
        <dt>장소</dt><dd>{p.project_place}</dd>
        <dt>업체</dt><dd>{company}</dd>
        <dt>등록자</dt><dd>{writerName}</dd>
        {existing && <><dt>등록일</dt><dd>{showDate(existing.app_date)}</dd></>}
        {showAcc?.account && (
          <><dt>입금 계좌</dt><dd>
            {showAcc.bank} {showAcc.account} {showAcc.holder} {showAcc.sure ? <CopyButton text={showAcc.account} what="계좌번호" /> : <span className="error">{UNSURE_ACCOUNT}</span>}
            {lineMoved && <span className="error"> 바뀌기 전 업체 「{company}」의 계좌입니다. 계좌를 다시 확인해 주세요.</span>}
          </dd></>
        )}
        {existing && due && <><dt>지급예정일</dt><dd className="k">{showDate(due)}{movedDue?.has(existing.num) ? <> <DueMoved c={movedDue.get(existing.num)!} /></> : null}</dd></>}
      </dl>
      {(p.description ?? "").trim() && (
        <details className="more noprint">
          <summary>프로젝트 설명 보기</summary>
          <p className="pre">{p.description}</p>
        </details>
      )}
      <table className="tbl-cyan m-lines">
        <thead><tr><th>번호</th><th className="l">항목</th><th className="n">단가</th><th className="n">수량</th><th className="n">일</th><th className="n">견적가</th><th className="n">실행가</th></tr></thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.num}><td className="m-hide keep">{l.num}</td><td className="l m-title plain">{l.cate1_name} / {l.cate2_name}</td><td className="n" data-l="단가">{won(l.quo_price ?? 0)}</td><td className="n" data-l="수량">{won(l.quo_soo ?? 0)}</td><td className="n" data-l="일">{won(l.quo_day ?? 0)}</td><td className="n" data-l="견적가">{won(l.quo_expect ?? 0)}</td><td className="n k" data-l="실행가">{won(l.quo_execute ?? 0)}</td></tr>
          ))}
          {saveOff && <tr><td colSpan={7} className="c error m-title">{goneText}{paymentActions(me, existing).includes("delete") && " 페이먼트를 삭제하고 다시 만들어 주세요."}</td></tr>}
        </tbody>
        <tfoot><tr className="total"><td colSpan={5} className="m-title">합계</td><td className="n" data-l="견적가">{won(sumExpect)}</td><td className="n" data-l="실행가">{won(sumExec)}</td></tr></tfoot>
      </table>

      {regCheck && regDiff && (
        <p className="pay-gap noprint" role="alert">
          <span className="chip danger">{ACCOUNT_DIFF[regDiff].label}</span> 입금 계좌 {showAcc?.bank} {showAcc?.account} {showAcc?.holder}
          {regCheck.registered.length
            ? <> · 업체 등록 계좌: {regCheck.registered.map((a) => `${a.bank} ${a.account} ${a.holder}`.trim()).join(" / ")}</>
            : <> · 「{coNow}」{josa(coNow, "은는")} 업체 등록에 확인된 계좌가 없습니다</>}
        </p>
      )}
      {existing && !editable && lineMoved && (
        <p className="pay-gap noprint" role="note"><span className="chip danger">업체 다름</span> 항목의 업체명({lineCompany.join(", ") || "없음"})이 이 페이먼트의 업체({company})와 다릅니다. 업체와 입금 계좌가 맞는지 확인해 주세요.</p>
      )}
      {payCompanies.map((co) => ({ co, edited: edits?.get(nameKey(co)) })).map(({ co, edited }) => edited && (
        <p key={co} className="pay-gap noprint" role="note"><span className="chip danger">{SIGN.account}</span> 「{co}」 {
          edited.kind === "added" ? <>전부터 지급하던 업체명인데, {showDate(edited.at)}에 {edited.who} 님이 업체를 새로 등록했습니다</>
          : edited.kind === "renamed" ? <>전부터 지급하던 업체명인데, {showDate(edited.at)}에 {edited.who} 님이 다른 업체({edited.before || "이름 없음"})의 이름을 이 업체명으로 바꿨습니다</>
          : <>업체 등록 계좌가 {showDate(edited.at)}에 {edited.who} 님에 의해 바뀌었습니다{edited.before || edited.after ? ` (${edited.before || "없음"} → ${edited.after || "없음"})` : ""}</>
        }. 업체에 맞는 계좌인지 확인해 주세요.</p>
      ))}
      {notes.map((n) => (
        <p key={n.label} className="pay-gap noprint" role="note"><span className="chip danger">{n.label}</span> {n.text}</p>
      ))}
      <ActionForm data-item={existing ? `pay:${existing.num}` : undefined} ver={existing ? verOf(existing, PAYMENT_VER) : undefined} action={savePaymentAction} className="panel form-grid">
        <input type="hidden" name="num" value={existing?.num ?? ""} />
        <input type="hidden" name="pro_num" value={p.pro_num} />
        {!existing && <Once />}
        {!existing && lineNums.map((n) => <input key={n} type="hidden" name="line" value={n} />)}
        {/* 금액 칸을 채울 때 본 줄 실행가 합계. 저장할 때 그사이 줄이 바뀌었는지 가린다 */}
        <input type="hidden" name="_line_sum" value={sumExec} />
        {/* 입금 계좌를 고른 업체. 저장할 때 그사이 줄의 업체가 바뀌었으면 받지 않고 화면을 다시 열어 새 업체의 입금 계좌를 고르게 한다 */}
        <input type="hidden" name="_payee_company" value={payeeOf.trim()} />
        <input type="hidden" name="_payee_seen" value={payeesVer(payees)} />
        {editable && taxBlocked && <p className="wide error" role="alert">{taxBlocked}</p>}
        <fieldset disabled={!editable} className="wide fields">
          <TaxMoney of={String(sumExec)} supply={form.supply} amount={form.amount} tax={v.tax} pay={form.pay} options={taxes} rules={taxRules} locked={!editable || saveOff} known={existing ? known : undefined} nowPay={nowPay === null ? undefined : nowFormulaText(nowPay)} />
          {existing && editable && !accountComplete(acc) && <p className="wide error">은행·계좌번호·예금주 가운데 비어 있는 칸이 있습니다. 예전 계좌 칸 「{existing.pay_account}」을 보고 채워 주세요. 세 칸이 다 있어야 저장됩니다.</p>}
          {existing && editable && accountComplete(acc) && !acc.sure && <p className="wide error">예전 계좌 칸 「{acc.raw}」을 자동으로 나눈 값입니다. 은행·계좌번호·예금주가 맞는지 확인하고 저장해 주세요.</p>}
          <PayeeFields of={payeeOf.trim()} name={v.pay_name} phone={v.pay_phone} bank={acc.bank} account={acc.account} holder={acc.holder} cut={!!auto?.cut} choices={distinct > 1 ? payees : []} />
          <PayDateReason date={v.pay_date} reason={dateReason} options={payDateReasons} lenient={!!existing && !dateReason && !!v.pay_date} raw={oddDate} />
          <span className="gap" />
          <label className="wide"><FieldName req>세부사항</FieldName><textarea name="pay_remark" defaultValue={v.remark} required rows={8} maxLength={2000} placeholder="무엇에 대한 지급인지 입력해 주세요 (예: 무대 설치 2일, 인력 4명)" /></label>
        </fieldset>
        <PayFiles target={existing ? `pay=${existing.num}` : `pro=${proNum}${lineNums.map((n) => `&line=${n}`).join("")}`} pay={existing?.num} party={partyOf(existing ? [existing.com_name] : lines.map((l) => l.quo_company))} files={files} canAdd={mine} canEdit={editable} approving={canDecide} />
        {editable && !taxBlocked && (
          <div className="wide actions noprint">
            {requestable ? (
              <>
                <ConfirmButton message={`${payeeOf} 페이먼트를 저장하고 승인요청 하시겠습니까?`} className="btn primary" name="intent" value="request" off={saveOff}>저장하고 승인요청</ConfirmButton>
                <button className="btn" type="submit" name="intent" value="save" disabled={saveOff}>저장만 (임시저장)</button>
              </>
            ) : (
              <button className="btn primary" type="submit" name="intent" value="save" disabled={saveOff}>저장</button>
            )}
          </div>
        )}
      </ActionForm>

      {existing && (
        <div className="panel">
          <h2 id="pay-sign" className="anchor">결재</h2>
          {changed && (
            <div className="noprint">
              <h3>반려 뒤 바뀐 것</h3>
              <FilesMoved />
              {changed.length ? (
                <div className="tbl-wrap"><table className="tbl-diff">
                  <thead><tr><th>칸</th><th>반려할 때</th><th>지금</th></tr></thead>
                  <tbody>{changed.map((c) => <tr key={c.label}><td>{c.label}</td><td>{c.before || "-"}</td><td><b>{c.after || "-"}</b></td></tr>)}</tbody>
                </table></div>
              ) : <p className="muted">반려할 때와 내용이 같습니다.</p>}
            </div>
          )}
          <table className="sign">
            <thead><tr>{signs.map((g) => <th key={g.title}>{g.title}</th>)}</tr></thead>
            <tbody><tr>
              {signs.map((g) => <td key={g.title}><Sign s={g} /></td>)}
            </tr></tbody>
          </table>
          <div className="row-actions noprint">
            <PaymentButtons me={me} p={existing} back={back} reasons={rejectReasons} dueSaved={adminTeam ? due : undefined} />
            {paymentDueEditable(me, existing) && !paymentActions(me, existing).includes("adminApprove") && (
              <ActionForm data-item={`pay:${existing.num}`} action={savePayDue} data-keep={dueKeep(existing.num)} className="due-edit">
                <input type="hidden" name="num" value={existing.num} />
                <input type="hidden" name="back" value={back} />
                <FilesHold free />
                <PayDueField seen={dueSeenOf(existing)} saved={due} wish={duePrefill(existing)} title="지급예정일" save={{ action: savePayDue, className: "btn small", text: "지급예정일 저장" }} />
              </ActionForm>
            )}
          </div>
          {isCeo(me) && payoutPassed(existing) && <p className="muted noprint">{payoutPassedText(existing.due_date)}</p>}
          {log.length > 0 && (
            <ul className="log">
              {log.map((l, i) => <li key={i}>{showStamp(l.created_at)} · {l.actor_name} · {ACTION[l.action] ?? l.action}{l.reason ? (isRejectAction(l.action) ? ` · 사유: ${l.reason}` : ` · ${l.reason}`) : ""}</li>)}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
