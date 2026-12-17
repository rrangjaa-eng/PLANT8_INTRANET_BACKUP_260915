import { DATE_RANGE, kstYear, showDate, showDates, toIso } from "@/lib/dates";
import Link from "next/link";
import { PopLink } from "@/components/Pop";
import { AccountDiff } from "@/components/AccountDiff";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { idOf, qs, sp } from "@/lib/form";
import { signedAmount, won } from "@/lib/money";
import { canSeeProject, isAdminTeam, isMgmt, sameId } from "@/lib/roles";
import { LINE_STATUS, paymentActions, paymentDueEditable, paymentStuckNoLeader } from "@/lib/rules";
import { getSettings } from "@/lib/settings";
import { payGap } from "@/lib/payAmount";
import { dateReasons } from "@/lib/repo/paymentNotes";
import { accountMismatch } from "@/lib/repo/accounts";
import { listPayments, PAYMENT_SORT, paymentFilterOptions, type PaymentFilter, type PaymentRow } from "@/lib/repo/payments";
import { getProject, projectYears } from "@/lib/repo/projects";
import { Flash } from "@/components/Flash";
import { Pager } from "@/components/Pager";
import { PaymentButtons } from "@/components/PaymentButtons";
import { savePayDue } from "./actions";
import { SortTh, type SortCtx } from "@/components/SortTh";
import { parseSort, sortParams } from "@/lib/sort";
import { FilterFold } from "@/components/FilterFold";
import { ActionForm } from "@/components/ActionForm";
import { yes } from "@/lib/flags";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "페이먼트" };



const REJECTED_BY: Record<string, "leader" | "admin" | "ceo"> = { [LINE_STATUS.leaderRejected]: "leader", [LINE_STATUS.adminRejected]: "admin", [LINE_STATUS.ceoRejected]: "ceo" };

/** 반려는 반려한 단계의 칸에만 적는다. 누가 반려했는지 알 수 없는 옛 자료만 세 칸 모두에 적는다 */
function Step({ v, p, step }: { v: string | null; p: PaymentRow; step: "leader" | "admin" | "ceo" }) {
  if (yes(v)) return <span className="chip yes">승인</span>;
  if ((p.PAY_STATUS ?? "").trim() === "R") {
    const by = REJECTED_BY[(p.line_status ?? "").trim()];
    return !by || by === step ? <span className="chip danger">반려</span> : <span className="muted">-</span>;
  }
  if (!yes(p.PAY_STATUS) && !yes(p.REQ_MANAGER)) return <span className="chip no">요청 전</span>;
  // 결재할 지금 팀장이 없으면 대기가 아니라 멈춘 것이다 (프로젝트 목록의 「팀장 없음」과 같다)
  if (step === "leader" && paymentStuckNoLeader(p)) return <span className="chip danger" title="작성자 팀에 지금 팀장이 없어 결재가 멈춰 있습니다. 직원현황에서 팀장을 지정해 주세요.">팀장 없음</span>;
  return <span className="chip no">대기</span>;
}

/** 지급요청 목록 (옛 payment/index) */
export default async function PaymentsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireUser();
  const q = sp(await searchParams);
  const st = await getSettings();
  const PER = st.perPayments;
  const thisYear = String(kstYear());
  const f: PaymentFilter = {
    // 주소에 년도가 없으면 올해(한 프로젝트만 볼 때는 전체), "전체"는 all.
    // P.NO로 찾을 때는 년도 칸과 상관없이 모든 해에서 찾는다. 년도 칸도 「전체」로 보여 준다
    gyear: q.search ? "all" : q.gyear === undefined ? (idOf(q.pro_num) ? "all" : thisYear) : q.gyear === "" ? "all" : q.gyear,
    subteam: q.subteam,
    partner: q.partner,
    writer: q.writer,
    search: q.search,
    project: q.project,
    pro_num: idOf(q.pro_num) ? String(idOf(q.pro_num)) : undefined,
    confirm: q.confirm,
  };
  const sort = parseSort(q, PAYMENT_SORT);
  const page = Math.min(100000, Math.max(1, Math.floor(Number(q.page)) || 1));
  const [{ list, total }, opt, years, onlyRaw] = await Promise.all([
    listPayments(f, me, (page - 1) * PER, PER, sort),
    paymentFilterOptions(me),
    projectYears(Number(thisYear), f.gyear),
    f.pro_num ? getProject(Number(f.pro_num)) : undefined,
  ]);
  // 「프로젝트 #362만 보는 중」의 362는 안에서 쓰는 번호라 프로젝트 번호([26234])와 헷갈린다. 볼 수 있는 프로젝트면 행사명을 보여 준다
  const onlyName = onlyRaw && canSeeProject(me, onlyRaw) ? (onlyRaw.project_name ?? "").trim() : "";
  // 검색 칸의 국·팀·등록자는 내가 볼 수 있는 지급요청에 있는 값만 (주소로 들어온 값은 고른 채로 보이게 더한다)
  const withPicked = (xs: string[], v?: string) => (v && !xs.includes(v) ? [...xs, v] : xs);
  const writerOpts = f.writer && !opt.writers.some((w) => sameId(w.neo_id, f.writer)) ? [...opt.writers, { neo_id: f.writer, neo_name: f.writer }] : opt.writers;
  const params: Record<string, string> = Object.fromEntries(Object.entries({ ...f, ...sortParams(sort) }).map(([k, v]) => [k, typeof v === "string" ? v : ""]));
  const sc: SortCtx = { base: "/payments", params, sort };
  // 삭제·검색으로 쪽 수가 줄었으면 마지막 쪽으로 (빈 쪽이 보이지 않게)
  const lastPage = Math.max(1, Math.ceil(total / PER));
  if (page > lastPage) redirect("/payments" + qs({ ...params, page: lastPage, msg: q.msg, error: q.error }));
  const back = "/payments" + qs({ ...params, page });
  // 등록 계좌와 다름: 이 목록에서 바로 결재할 수 있는 건만 견준다 (끝난 옛 건까지 표시하면 경고가 묻힌다)
  const [why, accDiff] = await Promise.all([
    dateReasons(list.map((p) => p.num)),
    accountMismatch(list.filter((p) => paymentActions(me, p).some((a) => a.endsWith("Approve")))),
  ]);
  const filtered = Object.entries(f).some(([k, v]) => v && !(k === "gyear" && v === "all"));
  const mgmt = isMgmt(me);
  const adminTeam = isAdminTeam(me);

  return (
    <div className="m-page">
      <div className="head"><h1>페이먼트</h1></div>
      <Flash q={q} />
      <FilterFold id="ff-payments" on={Object.entries(f).some(([k, v]) => (k === "gyear" ? v !== thisYear : k !== "pro_num" && !!v))} />
      <form className="panel filters one" method="get">
        <label>년도
          <select name="gyear" defaultValue={f.gyear}>
            <option value="all">전체</option>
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
        <label>결재 구분
          <select name="confirm" defaultValue={f.confirm ?? ""}>
            <option value="">전체</option>
            <option value="N">요청 전</option>
            <option value="K">팀장 결재 대기</option>
            <option value="A">관리팀 결재 대기</option>
            <option value="Y">대표 결재 대기</option>
            <option value="D">대표 승인 완료</option>
            <option value="R">반려</option>
          </select>
        </label>
        {f.pro_num && <input type="hidden" name="pro_num" value={f.pro_num} />}
        {sort && <><input type="hidden" name="sort" value={sort.key} /><input type="hidden" name="dir" value={sort.dir} /></>}
        <button className="btn primary" type="submit">검색</button>
        <Link className="btn" href="/payments">초기화</Link>
        <span className="f-count"><b>{total.toLocaleString()}건</b></span>
      </form>
      {/* 건수는 PC에서 검색 조건 줄 끝에, 휴대폰에서는 예전처럼 아래 줄에 보인다 */}
      <p className={f.pro_num ? "muted" : "muted f-count-m"}><span className="f-count-m">{total.toLocaleString()}건{f.pro_num ? " · " : null}</span>{f.pro_num ? <>{onlyName ? <>「{onlyName}」 프로젝트</> : "한 프로젝트"}만 보는 중 <Link href="/payments">전체 보기</Link></> : null}</p>
      <div className="tbl-wrap m-cards m-payments">
        <table>
          <thead>
            <tr>
              <SortTh k="num" ctx={sc}>P.NO</SortTh><SortTh k="project" ctx={sc}>행사명</SortTh><SortTh k="company" ctx={sc}>업체(페이먼트)</SortTh><SortTh k="app" ctx={sc}>등록일</SortTh><SortTh k="pdate" ctx={sc}>행사일</SortTh><SortTh k="money" ctx={sc} className="n">금액</SortTh><SortTh k="paydate" ctx={sc}>지급희망일</SortTh><SortTh k="due" ctx={sc}>지급예정일</SortTh><SortTh k="writer" ctx={sc}>등록자</SortTh>
              <SortTh k="leader" ctx={sc} className="c">팀장</SortTh><SortTh k="admin" ctx={sc} className="c">관리팀</SortTh><SortTh k="ceo" ctx={sc} className="c">대표</SortTh><th>삭제</th>
            </tr>
          </thead>
          <tbody>
            {list.map((p) => {
              const gap = payGap(st.taxRules, p.tax, p.exec_sum, p.pay_money, p.frozen_pay);
              return (
              <tr key={p.num} className={yes(p.REQ_CEO) ? "done" : undefined}>
                <td className="m-no" data-l="P.NO">{p.num}</td>
                <td className="wrap m-sub"><Link href={`/projects/${p.pro_num}/lines`}>{p.project_name}</Link></td>
                <td className="wrap m-title"><PopLink kind="pay" href={`/payments/request?num=${p.num}`}>{(p.com_name ?? "").trim() || "(업체명 없음)"}</PopLink></td>
                <td className="nowrap" data-l="등록일">{showDate(p.app_date)}</td>
                <td data-l="행사일">{showDates(p.project_date)}</td>
                <td className="n m-money">{gap ? <span className="amt">{won(p.pay_money) || p.pay_money}</span> : won(p.pay_money) || p.pay_money}{gap ? <span className="sub gap" title="지급 금액이 묶인 줄의 실행가(세금 포함)와 다릅니다">실행가와 다름 {signedAmount(gap)}</span> : null}<AccountDiff kind={accDiff.get(p.num)} /></td>
                <td data-l="지급희망일">{showDates(p.pay_date)}{why.get(p.num) && <span className="sub" title="지급희망일 사유">{why.get(p.num)}</span>}</td>
                {/* 지급예정일: 관리팀은 승인요청이 올라오면 날짜만 따로 저장할 수 있고(희망일이 미리 들어가 있다), 승인하면 칸의 날짜가 함께 저장된다.
                    승인 뒤에도 고친다. 다른 사람은 보기만 한다. 칸 하나를 승인 폼(adm-번호)에 묶어 「저장」과 「승인」이 같은 날짜를 보낸다 */}
                <td className="due" data-l="지급예정일">
                  {adminTeam && paymentActions(me, p).includes("adminApprove") ? (
                    <span className="due-edit">
                      <input type="date" name="due_date" form={`adm-${p.num}`} defaultValue={p.due_date ?? toIso(p.pay_date)} {...DATE_RANGE} aria-label={`P.NO ${p.num} 지급예정일`} />
                      <button className="btn mini" type="submit" form={`adm-${p.num}`} formAction={savePayDue} aria-label={`P.NO ${p.num} 지급예정일 저장`}>저장</button>
                      {/* 아직 저장하지 않은 날짜(희망일을 미리 넣어 둔 것)는 저장된 날짜와 구분한다 */}
                      {!p.due_date && <span className="sub due-unsaved">저장 전</span>}
                    </span>
                  ) : paymentDueEditable(me, p) ? (
                    <ActionForm action={savePayDue} className="due-edit">
                      <input type="hidden" name="num" value={p.num} />
                      <input type="hidden" name="back" value={back} />
                      <input type="date" name="due_date" defaultValue={p.due_date ?? ""} {...DATE_RANGE} aria-label={`P.NO ${p.num} 지급예정일`} />
                      <button className="btn mini" type="submit" aria-label={`P.NO ${p.num} 지급예정일 저장`}>저장</button>
                    </ActionForm>
                  ) : showDate(p.due_date)}
                </td>
                <td data-l="등록자">{p.writer_name ?? p.pay_wirteid}</td>
                {/* 결재 단추는 옛 화면처럼 각 단계 칸 안에 작게 둔다 (누구 결재인지는 칸 머리가 말해 준다) */}
                <td className="c step m-step m-first" data-l="팀장"><Step v={p.REQ_MANAGER} p={p} step="leader" />
                  <PaymentButtons me={me} p={p} back={back} reasons={st.rejectReasons} compact only={["leaderApprove", "leaderReject"]} /></td>
                <td className="c step m-step" data-l="관리팀"><Step v={p.REQ_ADMIN} p={p} step="admin" /><PaymentButtons me={me} p={p} back={back} reasons={st.rejectReasons} compact only={["adminApprove", "adminReject"]} approveFormId={`adm-${p.num}`} /></td>
                <td className="c step m-step" data-l="대표"><Step v={p.REQ_CEO} p={p} step="ceo" /><PaymentButtons me={me} p={p} back={back} reasons={st.rejectReasons} compact only={["ceoApprove", "ceoReset"]} /></td>
                <td className="c m-del"><PaymentButtons me={me} p={p} back={back} reasons={st.rejectReasons} compact only={["delete"]} /></td>
              </tr>
              );
            })}
            {!list.length && <tr><td colSpan={13} className="c muted m-full">{filtered ? f.gyear === "all" ? "조건에 맞는 페이먼트가 없습니다. 조건을 바꾸거나 「초기화」를 눌러 보세요." : "조건에 맞는 페이먼트가 없습니다. 년도를 「전체」로 바꾸거나 「초기화」를 눌러 보세요." : "등록된 페이먼트가 없습니다."}</td></tr>}
          </tbody>
        </table>
      </div>
      <Pager base="/payments" page={page} total={total} per={PER} params={params} />
    </div>
  );
}
