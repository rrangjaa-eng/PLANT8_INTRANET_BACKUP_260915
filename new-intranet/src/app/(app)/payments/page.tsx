import { Why } from "@/components/Why";
import { kstYear, parseYmd } from "@/lib/dates";
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { idOf, qs, sp } from "@/lib/form";
import { canSeeProject, isAdminTeam, isMgmt, sameId, type Member } from "@/lib/roles";
import { noLeaderText, rejectLabel, paymentActions, paymentDueEditable, paymentStepShow, type PaymentAction, type PayStep } from "@/lib/rules";
import { snapshot } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import type { Settings } from "@/lib/settingsRules";
import { payGap } from "@/lib/payAmount";
import { dateReasons } from "@/lib/repo/paymentNotes";
import { accountMismatch } from "@/lib/repo/accounts";
import { dueSeenOf } from "@/lib/round";
import { listPayments, PAYMENT_SORT, paymentFilterOptions, type PaymentFilter, type PaymentRow } from "@/lib/repo/payments";
import { getProject, projectYears } from "@/lib/repo/projects";
import { dueChanges, listSigns } from "@/lib/repo/paymentSigns";
import { personNames } from "@/lib/repo/members";
import { Flash } from "@/components/Flash";
import { Pager } from "@/components/Pager";
import { PaymentButtons } from "@/components/PaymentButtons";
import { SortTh, type SortCtx } from "@/components/SortTh";
import { parseSort, sortParams } from "@/lib/sort";
import { ListTabs } from "@/components/ListTabs";
import { FilterFold } from "@/components/FilterFold";
import { AnyNote } from "@/components/AnyNote";
import { yes } from "@/lib/flags";
import { won } from "@/lib/money";
import { WaitingChip } from "@/components/Turn";
import { ActionForm } from "@/components/ActionForm";
import { DateInput } from "@/components/DateInput";
import { PayDueManyField } from "@/components/PayDueField";
import { PickAll } from "@/components/PickAll";
import { savePayDues } from "./actions";
import { DuesButton } from "./DuesButton";
import { PayDueCell, PayLeadCells, PayMoneyCell, PayWishCell, PayWriterCell } from "@/components/PayCells";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "페이먼트" };



/** 결재 칸 하나: 무엇을 보일지는 rules.ts paymentStepShow 한 곳에서 정한다 */
function Step({ p, step, names }: { p: PaymentRow; step: PayStep; names: ReadonlyMap<string, string> }) {
  switch (paymentStepShow(p, step)) {
    case "approved": return <span className="chip yes">승인</span>;
    // 반려는 반려한 단계의 칸에만 보이므로 칸 머리가 단계를 말해 준다
    case "rejected": return <span className="chip danger">{rejectLabel(null)}</span>;
    case "notTurn": return <span className="muted">-</span>;
    case "notRequested": return <span className="chip no">요청 전</span>;
    // 결재할 지금 팀장이 없으면 대기가 아니라 멈춘 것이다 (프로젝트 목록의 「팀장 없음」과 같다)
    case "noLeader": return <Why className="chip danger" text={noLeaderText(p.approver_team, "stuck")}>팀장 없음</Why>;
    case "waiting": return <WaitingChip p={p} names={names} />;
  }
}

/** 맨 끝 칸의 단추: 올린 사람이 요청을 거두거나 지운다 */
const END: PaymentAction[] = ["requestCancel", "delete"];

/** 지급요청 목록 (옛 payment/index) */
export default async function PaymentsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireUser();
  const q = sp(await searchParams);
  const st = await getSettings();
  // 줄과 줄에 붙는 표시(사유·계좌 다름·반려 뒤 바뀜 등)를 한 시점으로 읽는다(점검 19)
  return snapshot(() => listView(me, q, st));
}

async function listView(me: Member, q: ReturnType<typeof sp>, st: Settings) {
  const PER = st.perPayments;
  const thisYear = String(kstYear());
  // 「내 차례」: 결재 대기 화면에 모이는 것과 같은 건을 목록 표로 본다
  const turn = q.view === "turn";
  // 처음 화면: 올해 것과, 해와 상관없이 결재나 지급이 안 끝난 것. 1월에 열어도 지난해 행사의 안 보낸 건이 보인다 (여러 명이 쓸 때 보고서 23번)
  const firstYear = `${thisYear}+`;
  const f: PaymentFilter = {
    // 주소에 연도가 없으면 처음 화면(한 프로젝트만 볼 때는 전체), "전체"는 all. 지급예정일 기간을 넣었으면 연도 칸과 상관없이 찾는다
    // P.NO로 찾을 때는 연도 칸과 상관없이 모든 해에서 찾는다. 연도 칸도 「전체」로 보여 준다
    gyear: q.search || q.due_from || q.due_to ? "all" : q.gyear === undefined ? (turn || idOf(q.pro_num) || q.company ? "all" : firstYear) : q.gyear === "" ? "all" : q.gyear,
    subteam: q.subteam,
    partner: q.partner,
    company: q.company,
    writer: q.writer,
    search: q.search,
    project: q.project,
    pro_num: idOf(q.pro_num) ? String(idOf(q.pro_num)) : undefined,
    confirm: q.confirm,
    money: q.money,
    myTurn: turn || undefined,
    any: q.any,
    due_from: q.due_from,
    due_to: q.due_to,
  };
  const sort = parseSort(q, PAYMENT_SORT);
  const page = Math.min(100000, Math.max(1, Math.floor(Number(q.page)) || 1));
  // 목록과 그 건들의 사유·계좌·예정일 표시는 한 시점의 값으로 읽는다
  const { list, total, sum, why, accDiff, moved, signs } = await snapshot(async () => {
    const { list, total, sum } = await listPayments(f, me, (page - 1) * PER, PER, sort);
    // 등록 계좌와 다름, 요청서의 표시(listSigns): 이 목록에서 바로 결재할 수 있는 건만 견준다 (끝난 옛 건까지 표시하면 경고가 묻힌다)
    const approvable = list.filter((p) => paymentActions(me, p).some((a) => a.endsWith("Approve")));
    const [why, accDiff, moved, signs] = await Promise.all([
      dateReasons(list.map((p) => p.num)),
      accountMismatch(approvable),
      dueChanges(list),
      listSigns(approvable),
    ]);
    return { list, total, sum, why, accDiff, moved, signs };
  });
  const [opt, years, onlyRaw, members] = await Promise.all([
    paymentFilterOptions(me),
    projectYears(Number(thisYear), f.gyear?.replace("+", "")),
    f.pro_num ? getProject(Number(f.pro_num)) : undefined,
    personNames(),
  ]);
  // 「프로젝트 #362만 보는 중」의 362는 안에서 쓰는 번호라 프로젝트 번호([26234])와 헷갈린다. 볼 수 있는 프로젝트면 행사명을 보여 준다
  const onlyName = onlyRaw && canSeeProject(me, onlyRaw) ? (onlyRaw.project_name ?? "").trim() : "";
  /** 다른 화면의 건수를 눌러 좁혀 연 목록이면 무엇만 보는지 */
  const only = [f.pro_num && (onlyName ? `「${onlyName}」 프로젝트` : "한 프로젝트"), f.company && `업체 「${f.company}」`].filter(Boolean).join(", ");
  // 검색 칸의 국·팀·등록자는 내가 볼 수 있는 지급요청에 있는 값만 (주소로 들어온 값은 고른 채로 보이게 더한다. 등록자는 아이디 그대로: 이름을 찾아 주면 볼 수 없는 직원의 이름을 알려 주게 된다)
  const withPicked = (xs: string[], v?: string) => (v && !xs.includes(v) ? [...xs, v] : xs);
  const writerOpts = f.writer && !opt.writers.some((w) => sameId(w.neo_id, f.writer)) ? [...opt.writers, { neo_id: f.writer, neo_name: f.writer }] : opt.writers;
  const params: Record<string, string> = Object.fromEntries(Object.entries({ ...f, view: turn ? "turn" : "", ...sortParams(sort) }).map(([k, v]) => [k, typeof v === "string" ? v : ""]));
  const sc: SortCtx = { base: "/payments", params, sort };
  // 삭제·검색으로 쪽 수가 줄었으면 마지막 쪽으로 (빈 쪽이 보이지 않게)
  const lastPage = Math.max(1, Math.ceil(total / PER));
  if (page > lastPage) redirect("/payments" + qs({ ...params, page: lastPage, msg: q.msg, error: q.error }));
  const back = "/payments" + qs({ ...params, page });
  const names = new Map([...members.values()].map((w) => [w.neo_id, w.name]));
  /** 관리팀: 고른 건의 지급예정일을 한 번에 저장하는 폼 (지급예정일을 고칠 수 있는 줄이 있을 때만) */
  const DUES = "due-many";
  const duesOn = list.some((p) => paymentDueEditable(me, p));
  const sumText = `합계 ${won(sum)}원`;
  // 지울 수 있는 줄이 하나도 없으면 「삭제」 칸째 그리지 않는다(균형-06: 직원은 빈 칸만 남아 다른 칸이 좁아졌다)
  const delCol = list.some((p) => paymentActions(me, p).some((a) => END.includes(a)));
  const filtered = Object.entries(f).some(([k, v]) => v && !(k === "gyear" && v === "all"));
  const mgmt = isMgmt(me);
  const adminTeam = isAdminTeam(me);

  return (
    <div className="m-page">
      <div className="head"><h1>페이먼트</h1></div>
      <Flash q={q} />
      {[f.due_from, f.due_to].some((d) => d && !parseYmd(d)) && <p className="flash error" role="alert">지급예정일이 달력에 없는 날짜라 찾지 않았습니다. 날짜를 다시 골라 주세요.</p>}
      <ListTabs base="/payments" view={turn ? "turn" : sameId(f.writer, me.neo_id) ? "mine" : "all"} year={{ gyear: f.gyear !== firstYear ? f.gyear : undefined }} mine={{ writer: me.neo_id }} turn />
      <FilterFold on={Object.entries(f).some(([k, v]) => (k === "gyear" ? v !== (turn ? "all" : firstYear) : k !== "myTurn" && k !== "pro_num" && k !== "company" && !!v))}>
      <form className="panel filters one" method="get">
        <label>연도
          <select name="gyear" defaultValue={f.gyear}>
            <option value="all">전체</option>
            <option value={firstYear}>{thisYear} + 미완료 건</option>
            {years.map((y) => <option key={y}>{y}</option>)}
          </select>
        </label>
        {mgmt && (
          <>
            <label>팀<select name="subteam" defaultValue={f.subteam ?? ""}><option value="">전체</option>{withPicked(opt.subteams, f.subteam).map((t) => <option key={t}>{t}</option>)}</select></label>
          </>
        )}
        <label>업체<input name="partner" defaultValue={f.partner ?? ""} size={12} maxLength={100} /></label>
        <label>등록자
          <select name="writer" defaultValue={f.writer ?? ""}>
            <option value="">전체</option>
            {writerOpts.map((w) => <option key={w.neo_id} value={w.neo_id}>{w.neo_name}</option>)}
          </select>
        </label>
        <label>P.NO<input name="search" defaultValue={f.search ?? ""} size={6} inputMode="numeric" maxLength={12} /></label>
        <label>행사명<input name="project" defaultValue={f.project ?? ""} size={14} maxLength={100} /></label>
        <label>금액<input name="money" defaultValue={f.money ?? ""} size={10} maxLength={20} inputMode="numeric" pattern="[0-9０-９,，\-－\s]*원?" title="숫자와 쉼표만 적어 주세요. 적은 금액과 똑같은 건을 찾습니다." /></label>
        <label>결재 구분
          <select name="confirm" defaultValue={f.confirm ?? ""}>
            <option value="">전체</option>
            <option value="N">요청 전</option>
            <option value="O">결재 중 전체</option>
            <option value="K">팀장 결재 대기</option>
            <option value="A">관리팀 결재 대기</option>
            <option value="Y">대표 결재 대기</option>
            <option value="D">대표 승인 완료</option>
            <option value="R">반려</option>
          </select>
        </label>
        {turn && <input type="hidden" name="view" value="turn" />}
        <label>지급예정일 시작<DateInput name="due_from" defaultValue={f.due_from ?? ""} /></label>
        <label>지급예정일 끝<DateInput name="due_to" defaultValue={f.due_to ?? ""} /></label>
        {f.pro_num && <input type="hidden" name="pro_num" value={f.pro_num} />}
        {f.company && <input type="hidden" name="company" value={f.company} />}
        {f.any && <input type="hidden" name="any" value={f.any} />}
        {sort && <><input type="hidden" name="sort" value={sort.key} /><input type="hidden" name="dir" value={sort.dir} /></>}
        <button className="btn primary" type="submit">검색</button>
        <Link className="btn" href="/payments">초기화</Link>
        <span className="f-count"><b>{total.toLocaleString()}건</b><span>{sumText}</span></span>
      </form>
      </FilterFold>
      <AnyNote base="/payments" params={params} />
      {/* 건수는 PC에서 검색 조건 줄 끝에, 휴대폰에서는 예전처럼 아래 줄에 보인다 */}
      <p className={only ? "muted" : "muted f-count-m"}><span className="f-count-m">{total.toLocaleString()}건 · {sumText}{only ? " · " : null}</span>{only ? <>{only}만 보는 중 <Link href="/payments">전체 보기</Link></> : null}</p>
      {duesOn && (
        <ActionForm action={savePayDues} id={DUES} className="due-many noprint">
          <input type="hidden" name="back" value={back} />
          <PickAll form={DUES} name="pick" rows={list.map((p) => `${p.num}:${dueSeenOf(p)}`).join()} />
          <label>지급예정일 <PayDueManyField /></label>
          <DuesButton />
        </ActionForm>
      )}
      <div className="tbl-wrap m-cards m-payments">
        <table>
          <thead>
            <tr>
              <SortTh k="num" ctx={sc}>P.NO</SortTh><SortTh k="project" ctx={sc}>행사명</SortTh><SortTh k="company" ctx={sc} className="co">업체(페이먼트)</SortTh><SortTh k="app" ctx={sc}>등록일</SortTh><SortTh k="pdate" ctx={sc}>행사일</SortTh><SortTh k="money" ctx={sc} className="n">금액</SortTh><SortTh k="paydate" ctx={sc}>지급희망일</SortTh><SortTh k="due" ctx={sc}>지급예정일</SortTh><SortTh k="writer" ctx={sc}>등록자</SortTh>
              <SortTh k="leader" ctx={sc} className="c">팀장</SortTh><SortTh k="admin" ctx={sc} className="c">관리팀</SortTh><SortTh k="ceo" ctx={sc} className="c">대표</SortTh>{delCol && <th className="print-drop">취소·삭제</th>}
            </tr>
          </thead>
          <tbody>
            {list.map((p) => {
              const gap = payGap(st.taxRules, p.tax, p.exec_sum, p.pay_money, p.frozen_pay);
              const canApprove = adminTeam && paymentActions(me, p).includes("adminApprove");
              return (
              <tr key={p.num} className={yes(p.REQ_CEO) ? "done" : undefined}>
                <PayLeadCells p={p} signs={signs.get(p.num)} />
                <PayMoneyCell p={p} gap={gap} acc={accDiff.get(p.num)} />
                <PayWishCell p={p} why={why.get(p.num)} />
                {/* 지급예정일: 관리팀은 승인요청이 올라오면 날짜만 따로 저장할 수 있고(희망일이 미리 들어가 있다), 승인하면 칸의 날짜가 함께 저장된다. 다른 사람은 보기만 한다 */}
                <PayDueCell p={p} editable={canApprove || paymentDueEditable(me, p)} approveForm={canApprove} back={back} moved={moved.get(p.num)} pickForm={paymentDueEditable(me, p) ? DUES : undefined} />
                <PayWriterCell p={p} />
                {/* 결재 단추는 옛 화면처럼 각 단계 칸 안에 작게 둔다 (누구 결재인지는 칸 머리가 말해 준다) */}
                <td className="c step m-step m-first" data-l="팀장"><Step p={p} step="leader" names={names} />
                  <PaymentButtons me={me} p={p} back={back} reasons={st.rejectReasons} compact only={["leaderApprove", "leaderReject"]} /></td>
                <td className="c step m-step" data-l="관리팀"><Step p={p} step="admin" names={names} /><PaymentButtons me={me} p={p} back={back} reasons={st.rejectReasons} compact only={["adminApprove", "adminReject"]} approveFormId={`adm-${p.num}`} /></td>
                <td className="c step m-step" data-l="대표"><Step p={p} step="ceo" names={names} /><PaymentButtons me={me} p={p} back={back} reasons={st.rejectReasons} compact only={["ceoApprove", "ceoReset"]} /></td>
                {delCol && <td className="c m-del print-drop"><PaymentButtons me={me} p={p} back={back} reasons={st.rejectReasons} compact only={END} /></td>}
              </tr>
              );
            })}
            {!list.length && <tr><td colSpan={delCol ? 13 : 12} className="c muted m-full">{turn && f.gyear === "all" && Object.entries(f).every(([k, v]) => !v || k === "gyear" || k === "myTurn") ? "지금 내 차례인 페이먼트가 없습니다." : filtered ? f.gyear === "all" ? "조건에 맞는 페이먼트가 없습니다. 조건을 바꾸거나 「초기화」를 눌러 보세요." : "조건에 맞는 페이먼트가 없습니다. 연도를 「전체」로 바꾸거나 「초기화」를 눌러 보세요." : "등록된 페이먼트가 없습니다."}</td></tr>}
          </tbody>
        </table>
      </div>
      <Pager base="/payments" page={page} total={total} per={PER} params={params} />
    </div>
  );
}
