import Link from "next/link";
import { requireUser } from "@/lib/session";
import { sp, won } from "@/lib/form";
import { showDate, showDates, toIso } from "@/lib/dates";
import { isAdminTeam, isCeo, requestLevel } from "@/lib/roles";
import { LINE_STATUS, paymentActions, isLoss, rateText, projectActions, stuckNoLeader, type PaymentAction, type ProjectAction } from "@/lib/rules";
import { getSettings } from "@/lib/settings";
import { gapText, payGap } from "@/lib/payAmount";
import { shownName } from "@/lib/projectCode";
import { leaderMap, leaderOf, writerOptions } from "@/lib/repo/members";
import { dateReasons } from "@/lib/repo/paymentNotes";
import { accountMismatch } from "@/lib/repo/accounts";
import { listPayments, type PaymentRow } from "@/lib/repo/payments";
import { listProjects, type ProjectRow } from "@/lib/repo/projects";
import { Flash } from "@/components/Flash";
import { ConfirmButton } from "@/components/Confirm";
import { PaymentButtons } from "@/components/PaymentButtons";
import { PopLink } from "@/components/Pop";
import { projectApprove } from "../projects/actions";
import { savePayDue } from "../payments/actions";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게, U-19) */
export const metadata = { title: "결재 대기" };

/** 한 단계에서 한 번에 보여 주는 건수. 넘으면 목록 화면으로 안내한다 */
const MAX = 100;
/** 지급요청은 먼저 이만큼만 펼쳐 보이고 나머지는 「더 보기」에 접어 둔다 */
const FIRST = 20;
const BACK = "/inbox";

/** 결재 단계: 목록 화면의 「결재 구분」 값(K 팀장·A 관리팀·Y 대표)과 그 단계에서 내가 누르는 승인 */
const PAY_STEP = [
  { confirm: "K", approve: "leaderApprove", show: ["leaderApprove", "leaderReject"] },
  { confirm: "A", approve: "adminApprove", show: ["adminApprove", "adminReject"] },
  { confirm: "Y", approve: "ceoApprove", show: ["ceoApprove", "ceoReset"] },
] as const satisfies readonly { confirm: string; approve: PaymentAction; show: readonly PaymentAction[] }[];
const PRO_STEP = [
  { confirm: "K", action: "leader", label: "팀장 승인" },
  { confirm: "A", action: "admin", label: "관리팀 승인" },
  { confirm: "Y", action: "ceo", label: "대표 승인" },
] as const satisfies readonly { confirm: string; action: ProjectAction; label: string }[];

/** 행사일을 프로젝트 목록처럼 시작일·끝일 두 줄로 */
const dateLines = (v: string | null | undefined) => showDates(v).split(/(?<=\d)-(?=\d{4}\.)/).map((d, i, all) => <span key={i}>{d}{i < all.length - 1 ? "-" : ""}</span>);
const codeOf = (name: string | null | undefined) => (name ?? "").match(/^\s*\[(\d{3,})\]\s*/)?.[1] ?? "";

const REJECTED_BY: Record<string, string> = { [LINE_STATUS.leaderRejected]: "팀장 반려", [LINE_STATUS.adminRejected]: "관리팀 반려", [LINE_STATUS.ceoRejected]: "대표 반려" };

/**
 * 결재 대기: 내가 지금 승인·반려할 수 있는 지급요청과 프로젝트만 모아 보여 준다 (휴대폰용 첫 화면, 사용자 결정 2026-11-26).
 * PC에서는 페이먼트·프로젝트 목록과 같은 표(.inbox-pc)로, 휴대폰(760px 이하)에서는 카드(.inbox-m)로 보인다 (사용자 결정 2026-12-10).
 * 둘 다 그려 두고 화면 폭으로 한쪽만 보이게 한다. 보이지 않는 쪽의 폼은 누를 수 없으니 보내지지 않는다.
 * 누가 무엇을 결재할 수 있는지는 목록 화면과 같은 규칙(rules.ts paymentActions·projectActions)으로 정한다. 여기서 새로 정하는 권한은 없다.
 */
export default async function InboxPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireUser();
  const q = sp(await searchParams);
  const st = await getSettings();
  const adminTeam = isAdminTeam(me);
  // 내 역할로 결재할 수 있는 단계만 읽는다 (팀장 K, 관리팀 A, 대표 Y)
  const mine = (confirm: string) => (confirm === "K" ? requestLevel(me) !== "staff" : confirm === "A" ? adminTeam || (me.neo_subteam ?? "").trim() === "관리팀" : isCeo(me));
  const paySteps = PAY_STEP.filter((s) => mine(s.confirm));
  const proSteps = PRO_STEP.filter((s) => mine(s.confirm));

  const [payLists, proLists, returned, leaders, writers] = await Promise.all([
    Promise.all(paySteps.map((s) => listPayments({ confirm: s.confirm }, me, 0, MAX))),
    Promise.all(proSteps.map((s) => listProjects({ confirm: s.confirm, gyear: "all" }, me, 0, MAX))),
    // 반려되어 돌아온 내 지급요청: 고쳐서 다시 올려야 하는 것
    listPayments({ confirm: "R", writer: me.neo_id }, me, 0, MAX),
    leaderMap(),
    writerOptions(),
  ]);
  const pays: { p: PaymentRow; show: readonly PaymentAction[] }[] = [];
  let payMore = false;
  paySteps.forEach((s, i) => {
    if (payLists[i].total > payLists[i].list.length) payMore = true;
    for (const p of payLists[i].list) if (paymentActions(me, p).includes(s.approve) && !pays.some((x) => x.p.num === p.num)) pays.push({ p, show: s.show });
  });
  const pros: { p: ProjectRow; action: ProjectAction; label: string }[] = [];
  let proMore = false;
  proSteps.forEach((s, i) => {
    if (proLists[i].total > proLists[i].list.length) proMore = true;
    for (const p of proLists[i].list)
      if (projectActions(me, p, leaderOf(leaders, p.subteam), Number(p.writer_gone) === 1).includes(s.action) && !pros.some((x) => x.p.pro_num === p.pro_num)) pros.push({ p, action: s.action, label: s.label });
  });
  // 관리팀에게만: 담당 팀에 팀장이 없어 팀장 승인에서 멈춘 프로젝트. 직원현황에서 팀장을 지정해야 이어진다 (사용자 결정 2026-12-10)
  const stuck: ProjectRow[] = [];
  if (adminTeam) proSteps.forEach((s, i) => {
    if (s.confirm === "A") for (const p of proLists[i].list) if (stuckNoLeader(p, leaderOf(leaders, p.subteam))) stuck.push(p);
  });
  const [why, accDiff] = await Promise.all([dateReasons(pays.map((x) => x.p.num)), accountMismatch(pays.map((x) => x.p))]);
  const writerName = new Map(writers.map((w) => [w.neo_id, w.neo_name]));
  const nothing = !pays.length && !pros.length && !returned.list.length && !stuck.length;

  /** 지급요청 카드 한 장 */
  const payCard = ({ p, show }: (typeof pays)[number]) => {
              const gap = payGap(st.taxRules, p.tax, p.exec_sum, p.pay_money, p.frozen_pay);
              return (
              <li key={p.num} className="m-card">
                <div className="mc-top"><span className="mc-no">P.NO {p.num}</span><b className="mc-money">{won(p.pay_money) || p.pay_money}원</b></div>
                {gap ? <p className="mc-gap"><span className="chip danger">실행가와 다름</span> {gapText(gap)}원</p> : null}
                {accDiff.has(p.num) ? <p className="mc-gap"><span className="chip danger">등록 계좌와 다름</span></p> : null}
                <PopLink kind="pay" className="mc-title" href={`/payments/request?num=${p.num}`}>{(p.com_name ?? "").trim() || "(업체명 없음)"}</PopLink>
                <p className="mc-sub">{shownName(p.project_name)}</p>
                <dl className="mc-meta">
                  <div><dt>등록자</dt><dd>{p.writer_name ?? p.pay_wirteid}</dd></div>
                  <div><dt>등록일</dt><dd>{showDate(p.app_date)}</dd></div>
                  <div><dt>지급희망일</dt><dd>{showDates(p.pay_date) || "-"}{why.get(p.num) ? <span className="sub">{why.get(p.num)}</span> : null}</dd></div>
                  <div><dt>행사일</dt><dd>{showDates(p.project_date) || "-"}</dd></div>
                </dl>
                <PaymentButtons me={me} p={p} back={BACK} reasons={st.rejectReasons} only={[...show]} dueDefault={adminTeam ? p.due_date ?? toIso(p.pay_date) : undefined} dueSaved={!!p.due_date} />
              </li>
              );
  };
  /** 단계 이름: 서로 다른 단계의 건이 함께 올라와 있을 때만 단추 위에 적는다 (보통은 한 단계뿐이라 칸 머리 「결재」로 충분하다) */
  const stepName = (show: readonly PaymentAction[]) => (show.includes("leaderApprove") ? "팀장" : show.includes("adminApprove") ? "관리팀" : "대표");
  const mixed = new Set(pays.map((x) => stepName(x.show))).size > 1;
  /** PC 표의 페이먼트 한 줄: 칸과 부품은 페이먼트 목록과 같다 */
  const payRow = ({ p, show }: (typeof pays)[number]) => {
    const gap = payGap(st.taxRules, p.tax, p.exec_sum, p.pay_money, p.frozen_pay);
    const due = adminTeam && show.includes("adminApprove");
    return (
      <tr key={p.num}>
        <td className="nowrap">{p.num}</td>
        <td className="wrap ev"><Link href={`/projects/${p.pro_num}/lines`}>{shownName(p.project_name)}</Link></td>
        <td className="co" title={(p.com_name ?? "").trim() || undefined}><PopLink kind="pay" href={`/payments/request?num=${p.num}`}>{(p.com_name ?? "").trim() || "(업체명 없음)"}</PopLink></td>
        <td className="nowrap">{showDate(p.app_date)}</td>
        <td className="dates">{dateLines(p.project_date)}</td>
        <td className="n">{won(p.pay_money) || p.pay_money}{gap ? <span className="sub gap" title="지급 금액이 묶인 줄의 실행가(세금 포함)와 다릅니다">실행가와 다름 {gapText(gap)}</span> : null}{accDiff.has(p.num) ? <span className="sub gap" title="받을 계좌가 업체 등록 계좌와 다릅니다. 페이먼트를 열어 확인해 주세요">등록 계좌와 다름</span> : null}</td>
        <td>{showDates(p.pay_date)}{why.get(p.num) ? <span className="sub" title="지급희망일 사유">{why.get(p.num)}</span> : null}</td>
        <td className="due">
          {due ? (
            <span className="due-edit">
              <input type="date" name="due_date" form={`adm-${p.num}`} defaultValue={p.due_date ?? toIso(p.pay_date)} min="1990-01-01" max="2100-12-31" data-twin={`due-${p.num}`} aria-label={`P.NO ${p.num} 지급예정일`} />
              <button className="btn mini" type="submit" form={`adm-${p.num}`} formAction={savePayDue} aria-label={`P.NO ${p.num} 지급예정일 저장`}>저장</button>
              {!p.due_date && <span className="sub due-unsaved">저장 전</span>}
            </span>
          ) : showDate(p.due_date)}
        </td>
        <td className="nowrap">{p.writer_name ?? p.pay_wirteid}</td>
        <td className="c step">
          {mixed ? <span className="sub">{stepName(show)}</span> : null}
          <PaymentButtons me={me} p={p} back={BACK} reasons={st.rejectReasons} compact only={[...show]} approveFormId={`adm-${p.num}`} />
        </td>
      </tr>
    );
  };
  /** 종류가 둘 이상이면 맨 위에 바로가기를 둔다 (U-13: 지급요청이 많으면 프로젝트 결재가 맨 아래에 묻혔다) */
  const jumps = [
    pays.length ? { id: "inbox-pay", label: "페이먼트", n: pays.length } : null,
    pros.length ? { id: "inbox-pro", label: "프로젝트", n: pros.length } : null,
    returned.list.length ? { id: "inbox-back", label: "반려되어 돌아온 것", n: returned.total } : null,
  ].filter((x): x is { id: string; label: string; n: number } => !!x);

  return (
    <div className="m-page inbox">
      <div className="head"><h1>결재 대기</h1></div>
      <Flash q={q} />
      {jumps.length > 1 && (
        <nav className="inbox-jump" aria-label="결재 종류 바로가기">
          {jumps.map((j) => <a key={j.id} className="btn" href={`#${j.id}`}>{j.label} <b>{j.n}건</b></a>)}
        </nav>
      )}
      {nothing && (
        <div className="panel inbox-empty">
          <p>지금 결재할 것이 없습니다.</p>
          <div className="row-actions"><Link className="btn" href="/projects">프로젝트 보기</Link><Link className="btn" href="/payments">페이먼트 보기</Link></div>
        </div>
      )}

      {pays.length > 0 && (
        <section aria-labelledby="inbox-pay">
          <h2 id="inbox-pay">페이먼트 <span className="count">{pays.length}건</span></h2>
          <div className="tbl-wrap inbox-pc">
            <table>
              <thead>
                <tr><th>P.NO</th><th>행사명</th><th className="co">업체(페이먼트)</th><th>등록일</th><th>행사일</th><th className="n">금액</th><th>지급희망일</th><th>지급예정일</th><th>등록자</th><th className="c">결재</th></tr>
              </thead>
              <tbody>{pays.map(payRow)}</tbody>
            </table>
          </div>
          <div className="inbox-m">
            <ul className="m-list">
              {pays.slice(0, FIRST).map(payCard)}
            </ul>
            {pays.length > FIRST && (
              <details className="inbox-more">
                <summary>나머지 페이먼트 {pays.length - FIRST}건 더 보기</summary>
                <ul className="m-list">{pays.slice(FIRST).map(payCard)}</ul>
              </details>
            )}
          </div>
          {payMore && <p className="muted">한 번에 {MAX}건까지만 보입니다. 나머지는 <Link href="/payments">페이먼트 목록</Link>의 「결재 구분」으로 찾아 주세요.</p>}
        </section>
      )}

      {pros.length > 0 && (
        <section aria-labelledby="inbox-pro">
          <h2 id="inbox-pro">프로젝트 <span className="count">{pros.length}건</span></h2>
          <div className="tbl-wrap inbox-pc">
            <table>
              <thead>
                <tr><th>번호</th><th>클라이언트<span className="sub">담당자</span></th><th>행사일</th><th>행사명</th><th>국 · 팀</th><th>등록자</th><th className="n">계산서</th><th className="n">견적금액</th><th className="n">실행가</th><th className="n">수익률</th><th className="c">완료보고서</th><th className="c">승인</th></tr>
              </thead>
              <tbody>
                {pros.map(({ p, action, label }) => (
                  <tr key={p.pro_num}>
                    <td className="nowrap code">{codeOf(p.project_name) || "-"}</td>
                    <td><b className="cl">{p.client_kor}</b>{p.client_name ? <span className="sub">{p.client_name}</span> : null}</td>
                    <td className="dates">{dateLines(p.project_date)}</td>
                    <td className="wrap name"><Link href={`/projects/${p.pro_num}/edit`}>{shownName(p.project_name)}</Link></td>
                    <td className="nowrap">{p.subteam}{p.team ? <span className="sub">{p.team}</span> : null}</td>
                    <td className="nowrap">{writerName.get(p.writeid ?? "") ?? p.writeid}</td>
                    <td className="n">{won(p.invoice_price ?? 0)}</td>
                    <td className="n">{won(p.expect_total)}</td>
                    <td className="n">{won(p.execute_total)}</td>
                    <td className={isLoss(Number(p.expect_total), Number(p.execute_total)) ? "n loss" : "n"}>{rateText(Number(p.expect_total), Number(p.execute_total))}</td>
                    <td className="c"><PopLink kind="report" className="btn mini" href={`/projects/${p.pro_num}/preview`}>완료보고서</PopLink></td>
                    <td className="c">
                      <form action={projectApprove}>
                        <input type="hidden" name="pro_num" value={p.pro_num} />
                        <input type="hidden" name="action" value={action} />
                        <input type="hidden" name="back" value={BACK} />
                        <ConfirmButton message={`${label} 하시겠습니까?`} className="btn mini ok">{label}</ConfirmButton>
                      </form>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="m-list inbox-m">
            {pros.map(({ p, action, label }) => {
              const code = codeOf(p.project_name);
              return (
                <li key={p.pro_num} className="m-card">
                  <div className="mc-top"><span className="mc-no">{code ? `번호 ${code}` : "번호 없음"}</span><span className="mc-no">{showDates(p.project_date)}</span></div>
                  <Link className="mc-title" href={`/projects/${p.pro_num}/edit`}>{shownName(p.project_name)}</Link>
                  <p className="mc-sub">{p.client_kor}{p.client_name ? ` · ${p.client_name}` : ""}</p>
                  <dl className="mc-meta">
                    <div><dt>국 · 팀</dt><dd>{p.team ? `${p.team} · ` : ""}{p.subteam}</dd></div>
                    <div><dt>등록자</dt><dd>{writerName.get(p.writeid ?? "") ?? p.writeid}</dd></div>
                    <div><dt>견적금액</dt><dd className="num">{won(p.expect_total)}</dd></div>
                    <div><dt>실행가</dt><dd className="num">{won(p.execute_total)}</dd></div>
                    <div><dt>수익률</dt><dd className={isLoss(Number(p.expect_total), Number(p.execute_total)) ? "num loss" : "num"}>{rateText(Number(p.expect_total), Number(p.execute_total))}</dd></div>
                    <div><dt>계산서</dt><dd className="num">{won(p.invoice_price ?? 0)}</dd></div>
                  </dl>
                  <div className="row-actions">
                    <PopLink kind="report" className="btn small" href={`/projects/${p.pro_num}/preview`}>완료보고서</PopLink>
                    <form action={projectApprove}>
                      <input type="hidden" name="pro_num" value={p.pro_num} />
                      <input type="hidden" name="action" value={action} />
                      <input type="hidden" name="back" value={BACK} />
                      <ConfirmButton message={`${label} 하시겠습니까?`} className="btn small ok">{label}</ConfirmButton>
                    </form>
                  </div>
                </li>
              );
            })}
          </ul>
          {proMore && <p className="muted">한 번에 {MAX}건까지만 보입니다. 나머지는 <Link href="/projects">프로젝트 목록</Link>의 「승인 구분」으로 찾아 주세요.</p>}
        </section>
      )}

      {stuck.length > 0 && (
        <section aria-labelledby="inbox-stuck">
          <h2 id="inbox-stuck">팀장이 없어 멈춘 프로젝트 <span className="count">{stuck.length}건</span></h2>
          <p className="muted">담당 팀에 팀장이 없어 팀장 승인에서 멈춰 있습니다. <Link href="/members">직원현황</Link>에서 그 팀의 팀장을 지정하면 팀장 승인부터 이어집니다.</p>
          <div className="tbl-wrap inbox-pc">
            <table>
              <thead><tr><th>번호</th><th>행사일</th><th>행사명</th><th>국 · 팀</th><th>등록자</th><th className="c">팀장</th></tr></thead>
              <tbody>
                {stuck.map((p) => (
                  <tr key={p.pro_num}>
                    <td className="nowrap code">{codeOf(p.project_name) || "-"}</td>
                    <td className="dates">{dateLines(p.project_date)}</td>
                    <td className="wrap name"><Link href={`/projects/${p.pro_num}/edit`}>{shownName(p.project_name)}</Link></td>
                    <td className="nowrap">{p.subteam || "팀 없음"}{p.team ? <span className="sub">{p.team}</span> : null}</td>
                    <td className="nowrap">{writerName.get(p.writeid ?? "") ?? p.writeid}</td>
                    <td className="c"><span className="chip danger">팀장 없음</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="m-list inbox-m">
            {stuck.map((p) => (
              <li key={p.pro_num} className="m-card">
                <div className="mc-top"><span className="mc-no">{p.subteam || "팀 없음"}</span><span className="mc-no">{showDates(p.project_date)}</span></div>
                <Link className="mc-title" href={`/projects/${p.pro_num}/edit`}>{shownName(p.project_name)}</Link>
                <p className="mc-state"><span className="chip danger">팀장 없음</span> 등록자 {writerName.get(p.writeid ?? "") ?? p.writeid}</p>
              </li>
            ))}
          </ul>
        </section>
      )}

      {returned.list.length > 0 && (
        <section aria-labelledby="inbox-back">
          <h2 id="inbox-back">반려되어 돌아온 내 페이먼트 <span className="count">{returned.total}건</span></h2>
          <p className="muted inbox-pc">페이먼트를 열어 사유를 보고 고친 뒤 다시 승인요청해 주세요.</p>
          <div className="tbl-wrap inbox-pc">
            <table>
              <thead><tr><th>P.NO</th><th>행사명</th><th className="co">업체(페이먼트)</th><th>등록일</th><th>행사일</th><th className="n">금액</th><th className="c">반려</th></tr></thead>
              <tbody>
                {returned.list.map((p) => (
                  <tr key={p.num}>
                    <td className="nowrap">{p.num}</td>
                    <td className="wrap ev"><Link href={`/projects/${p.pro_num}/lines`}>{shownName(p.project_name)}</Link></td>
                    <td className="co" title={(p.com_name ?? "").trim() || undefined}><PopLink kind="pay" href={`/payments/request?num=${p.num}`}>{(p.com_name ?? "").trim() || "(업체명 없음)"}</PopLink></td>
                    <td className="nowrap">{showDate(p.app_date)}</td>
                    <td className="dates">{dateLines(p.project_date)}</td>
                    <td className="n">{won(p.pay_money) || p.pay_money}</td>
                    <td className="c"><span className="chip danger">{REJECTED_BY[(p.line_status ?? "").trim()] ?? "반려"}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="m-list inbox-m">
            {returned.list.map((p) => (
              <li key={p.num} className="m-card">
                <div className="mc-top"><span className="mc-no">P.NO {p.num}</span><b className="mc-money">{won(p.pay_money) || p.pay_money}원</b></div>
                <PopLink kind="pay" className="mc-title" href={`/payments/request?num=${p.num}`}>{(p.com_name ?? "").trim() || "(업체명 없음)"}</PopLink>
                <p className="mc-sub">{shownName(p.project_name)}</p>
                <p className="mc-state"><span className="chip danger">{REJECTED_BY[(p.line_status ?? "").trim()] ?? "반려"}</span> 페이먼트를 열어 사유를 보고 고친 뒤 다시 승인요청해 주세요.</p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
