import Link from "next/link";
import { signedAmount, won } from "@/lib/money";
import { showDate, showDates, toIso } from "@/lib/dates";
import type { Member } from "@/lib/roles";
import { LINE_STATUS, isLoss, rateText, type PaymentAction } from "@/lib/rules";
import type { getSettings } from "@/lib/settings";
import { payGap } from "@/lib/payAmount";
import { listCode, shownName } from "@/lib/projectCode";
import type { PaymentRow } from "@/lib/repo/payments";
import type { ProjectRow } from "@/lib/repo/projects";
import { ConfirmButton } from "@/components/Confirm";
import { PaymentButtons } from "@/components/PaymentButtons";
import { PopLink } from "@/components/Pop";
import { projectApprove } from "../projects/actions";
import { savePayDue } from "../payments/actions";
import { MAX, type Inbox, type PayItem, type ProItem } from "./load";

/*
 * 결재 대기의 묶음들. PC에서는 페이먼트·프로젝트 목록과 같은 표(.inbox-pc)로, 휴대폰(760px 이하)에서는 카드(.inbox-m)로 보인다 (사용자 결정 2026-12-10).
 * 둘 다 그려 두고 화면 폭으로 한쪽만 보이게 한다. 보이지 않는 쪽의 폼은 누를 수 없으니 보내지지 않는다.
 */

/** 지급요청은 먼저 이만큼만 펼쳐 보이고 나머지는 「더 보기」에 접어 둔다 */
const FIRST = 20;
export const BACK = "/inbox";

/** 행사일을 프로젝트 목록처럼 시작일·끝일 두 줄로 */
const dateLines = (v: string | null | undefined) => showDates(v).split(/(?<=\d)-(?=\d{4}\.)/).map((d, i, all) => <span key={i}>{d}{i < all.length - 1 ? "-" : ""}</span>);
const codeOf = (name: string | null | undefined) => listCode(name).code;
const comName = (p: PaymentRow) => (p.com_name ?? "").trim() || "(업체명 없음)";
const PayLink = ({ p, className }: { p: PaymentRow; className?: string }) => <PopLink kind="pay" className={className} href={`/payments/request?num=${p.num}`}>{comName(p)}</PopLink>;
const writerOf = (box: Inbox, p: ProjectRow) => box.writerName.get(p.writeid ?? "") ?? p.writeid;

const REJECTED_BY: Record<string, string> = { [LINE_STATUS.leaderRejected]: "팀장 반려", [LINE_STATUS.adminRejected]: "관리팀 반려", [LINE_STATUS.ceoRejected]: "대표 반려" };
const rejectedChip = (p: PaymentRow) => <span className="chip danger">{REJECTED_BY[(p.line_status ?? "").trim()] ?? "반려"}</span>;

type Ctx = { me: Member; st: Awaited<ReturnType<typeof getSettings>>; box: Inbox };

/** 단계 이름: 서로 다른 단계의 건이 함께 올라와 있을 때만 단추 위에 적는다 (보통은 한 단계뿐이라 칸 머리 「결재」로 충분하다) */
const stepName = (show: readonly PaymentAction[]) => (show.includes("leaderApprove") ? "팀장" : show.includes("adminApprove") ? "관리팀" : "대표");

/** 휴대폰: 지급요청 카드 한 장 */
function PayCard({ me, st, box, item: { p, show } }: Ctx & { item: PayItem }) {
  const gap = payGap(st.taxRules, p.tax, p.exec_sum, p.pay_money, p.frozen_pay);
  return (
    <li className="m-card">
      <div className="mc-top"><span className="mc-no">P.NO {p.num}</span><b className="mc-money">{won(p.pay_money) || p.pay_money}</b></div>
      {gap ? <p className="mc-gap"><span className="chip danger">실행가와 다름</span> {signedAmount(gap)}</p> : null}
      {box.accDiff.has(p.num) ? <p className="mc-gap"><span className="chip danger">등록 계좌와 다름</span></p> : null}
      <PayLink p={p} className="mc-title" />
      <p className="mc-sub">{shownName(p.project_name)}</p>
      <dl className="mc-meta">
        <div><dt>등록자</dt><dd>{p.writer_name ?? p.pay_wirteid}</dd></div>
        <div><dt>등록일</dt><dd>{showDate(p.app_date)}</dd></div>
        <div><dt>지급희망일</dt><dd>{showDates(p.pay_date) || "-"}{box.why.get(p.num) ? <span className="sub">{box.why.get(p.num)}</span> : null}</dd></div>
        <div><dt>행사일</dt><dd>{showDates(p.project_date) || "-"}</dd></div>
        {/* 관리팀이 정한 지급예정일: PC 표처럼 휴대폰에서도 보인다 (검토 12-16) */}
        {p.due_date ? <div><dt>지급예정일</dt><dd>{showDate(p.due_date)}</dd></div> : null}
      </dl>
      <PaymentButtons me={me} p={p} back={BACK} reasons={st.rejectReasons} only={[...show]} dueDefault={box.adminTeam ? p.due_date ?? toIso(p.pay_date) : undefined} dueSaved={!!p.due_date} />
    </li>
  );
}

/** PC 표의 페이먼트 한 줄: 칸과 부품은 페이먼트 목록과 같다 */
function PayRow({ me, st, box, item: { p, show }, mixed }: Ctx & { item: PayItem; mixed: boolean }) {
  const gap = payGap(st.taxRules, p.tax, p.exec_sum, p.pay_money, p.frozen_pay);
  const due = box.adminTeam && show.includes("adminApprove");
  return (
    <tr>
      <td className="nowrap">{p.num}</td>
      <td className="wrap ev"><Link href={`/projects/${p.pro_num}/lines`}>{shownName(p.project_name)}</Link></td>
      <td className="co" title={(p.com_name ?? "").trim() || undefined}><PayLink p={p} /></td>
      <td className="nowrap">{showDate(p.app_date)}</td>
      <td className="dates">{dateLines(p.project_date)}</td>
      <td className="n">{won(p.pay_money) || p.pay_money}{gap ? <span className="sub gap" title="지급 금액이 묶인 줄의 실행가(세금 포함)와 다릅니다">실행가와 다름 {signedAmount(gap)}</span> : null}{box.accDiff.has(p.num) ? <span className="sub gap" title="받을 계좌가 업체 등록 계좌와 다릅니다. 페이먼트를 열어 확인해 주세요">등록 계좌와 다름</span> : null}</td>
      <td>{showDates(p.pay_date)}{box.why.get(p.num) ? <span className="sub" title="지급희망일 사유">{box.why.get(p.num)}</span> : null}</td>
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
}

export function PaySection(c: Ctx) {
  const { pays, payCount, payMore } = c.box;
  if (!pays.length) return null;
  const mixed = new Set(pays.map((x) => stepName(x.show))).size > 1;
  const card = (item: PayItem) => <PayCard key={item.p.num} {...c} item={item} />;
  return (
    <section aria-labelledby="inbox-pay">
      <h2 id="inbox-pay">페이먼트 <span className="count">{payCount}건</span></h2>
      <div className="tbl-wrap inbox-pc">
        <table>
          <thead>
            <tr><th>P.NO</th><th>행사명</th><th className="co">업체(페이먼트)</th><th>등록일</th><th>행사일</th><th className="n">금액</th><th>지급희망일</th><th>지급예정일</th><th>등록자</th><th className="c">결재</th></tr>
          </thead>
          <tbody>{pays.map((item) => <PayRow key={item.p.num} {...c} item={item} mixed={mixed} />)}</tbody>
        </table>
      </div>
      <div className="inbox-m">
        <ul className="m-list">{pays.slice(0, FIRST).map(card)}</ul>
        {pays.length > FIRST && (
          <details className="inbox-more">
            <summary>나머지 페이먼트 {pays.length - FIRST}건 더 보기</summary>
            <ul className="m-list">{pays.slice(FIRST).map(card)}</ul>
          </details>
        )}
      </div>
      {payMore && <p className="muted">한 번에 {MAX}건까지만 보입니다. 나머지는 <Link href="/payments">페이먼트 목록</Link>의 「결재 구분」으로 찾아 주세요.</p>}
    </section>
  );
}

/** 프로젝트 승인 단추 (표·카드 같은 폼) */
function ProApprove({ item: { p, action, label }, size }: { item: ProItem; size: "mini" | "small" }) {
  return (
    <form action={projectApprove}>
      <input type="hidden" name="pro_num" value={p.pro_num} />
      <input type="hidden" name="action" value={action} />
      <input type="hidden" name="back" value={BACK} />
      <ConfirmButton message={`${label} 하시겠습니까?`} className={`btn ${size} ok`}>{label}</ConfirmButton>
    </form>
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
      <div className="tbl-wrap inbox-pc">
        <table>
          <thead>
            <tr><th>번호</th><th>클라이언트<span className="sub">담당자</span></th><th>행사일</th><th>행사명</th><th>국 · 팀</th><th>등록자</th><th className="n">계산서</th><th className="n">견적금액</th><th className="n">실행가</th><th className="n">수익률</th><th className="c">완료보고서</th><th className="c">승인</th></tr>
          </thead>
          <tbody>
            {pros.map((item) => {
              const { p } = item;
              return (
                <tr key={p.pro_num}>
                  <td className="nowrap code">{codeOf(p.project_name) || "-"}</td>
                  <td><b className="cl">{p.client_kor}</b>{p.client_name ? <span className="sub">{p.client_name}</span> : null}</td>
                  <td className="dates">{dateLines(p.project_date)}</td>
                  <td className="wrap name"><Link href={`/projects/${p.pro_num}/edit`}>{shownName(p.project_name)}</Link></td>
                  <td className="nowrap">{p.subteam}{p.team ? <span className="sub">{p.team}</span> : null}</td>
                  <td className="nowrap">{writerOf(box, p)}</td>
                  <td className="n">{won(p.invoice_price ?? 0)}</td>
                  <td className="n">{won(p.expect_total)}</td>
                  <td className="n">{won(p.execute_total)}</td>
                  <td className={loss(p) ? "n loss" : "n"}>{rate(p)}</td>
                  <td className="c"><PopLink kind="report" className="btn mini" href={`/projects/${p.pro_num}/preview`}>완료보고서</PopLink></td>
                  <td className="c"><ProApprove item={item} size="mini" /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <ul className="m-list inbox-m">
        {pros.map((item) => {
          const { p } = item;
          const code = codeOf(p.project_name);
          return (
            <li key={p.pro_num} className="m-card">
              <div className="mc-top"><span className="mc-no">{code ? `번호 ${code}` : "번호 없음"}</span><span className="mc-no">{showDates(p.project_date)}</span></div>
              <Link className="mc-title" href={`/projects/${p.pro_num}/edit`}>{shownName(p.project_name)}</Link>
              <p className="mc-sub">{p.client_kor}{p.client_name ? ` · ${p.client_name}` : ""}</p>
              <dl className="mc-meta">
                <div><dt>국 · 팀</dt><dd>{p.subteam}{p.team ? ` · ${p.team}` : ""}</dd></div>
                <div><dt>등록자</dt><dd>{writerOf(box, p)}</dd></div>
                <div><dt>견적금액</dt><dd className="num">{won(p.expect_total)}</dd></div>
                <div><dt>실행가</dt><dd className="num">{won(p.execute_total)}</dd></div>
                <div><dt>수익률</dt><dd className={loss(p) ? "num loss" : "num"}>{rate(p)}</dd></div>
                <div><dt>계산서</dt><dd className="num">{won(p.invoice_price ?? 0)}</dd></div>
              </dl>
              <div className="row-actions">
                <PopLink kind="report" className="btn small" href={`/projects/${p.pro_num}/preview`}>완료보고서</PopLink>
                <ProApprove item={item} size="small" />
              </div>
            </li>
          );
        })}
      </ul>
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
                <td className="nowrap">{writerOf(box, p)}</td>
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
            <p className="mc-state"><span className="chip danger">팀장 없음</span> 등록자 {writerOf(box, p)}</p>
          </li>
        ))}
      </ul>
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
      <div className="tbl-wrap inbox-pc">
        <table>
          <thead><tr><th>P.NO</th><th>행사명</th><th className="co">업체(페이먼트)</th><th>등록일</th><th>행사일</th><th className="n">금액</th><th className="c">반려</th></tr></thead>
          <tbody>
            {returned.list.map((p) => (
              <tr key={p.num}>
                <td className="nowrap">{p.num}</td>
                <td className="wrap ev"><Link href={`/projects/${p.pro_num}/lines`}>{shownName(p.project_name)}</Link></td>
                <td className="co" title={(p.com_name ?? "").trim() || undefined}><PayLink p={p} /></td>
                <td className="nowrap">{showDate(p.app_date)}</td>
                <td className="dates">{dateLines(p.project_date)}</td>
                <td className="n">{won(p.pay_money) || p.pay_money}</td>
                <td className="c">{rejectedChip(p)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="m-list inbox-m">
        {returned.list.map((p) => (
          <li key={p.num} className="m-card">
            <div className="mc-top"><span className="mc-no">P.NO {p.num}</span><b className="mc-money">{won(p.pay_money) || p.pay_money}</b></div>
            <PayLink p={p} className="mc-title" />
            <p className="mc-sub">{shownName(p.project_name)}</p>
            <p className="mc-state">{rejectedChip(p)}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
