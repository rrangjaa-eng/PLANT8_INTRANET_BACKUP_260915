import Link from "next/link";
import { requireUser } from "@/lib/session";
import { qs, sp } from "@/lib/form";
import { isMgmt, TEAMS, ALL_SUBTEAMS } from "@/lib/roles";
import { listPayments, type Payment, type PaymentFilter } from "@/lib/repo/payments";
import { writerOptions } from "@/lib/repo/members";
import { Flash } from "@/components/Flash";
import { Pager } from "@/components/Pager";
import { PaymentButtons } from "@/components/PaymentButtons";

const PER = 20;

function Step({ v, p }: { v: string | null; p: Payment }) {
  if ((v ?? "").trim() === "Y") return <span className="chip ok">승인</span>;
  if ((p.PAY_STATUS ?? "").trim() === "R") return <span className="chip danger">반려</span>;
  if ((p.PAY_STATUS ?? "").trim() !== "Y") return <span className="chip">요청 전</span>;
  return <span className="chip">대기</span>;
}

/** 지급요청 목록 (옛 payment/index) */
export default async function PaymentsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireUser();
  const q = sp(await searchParams);
  const thisYear = String(new Date(Date.now() + 9 * 3600e3).getUTCFullYear());
  const f: PaymentFilter = {
    gyear: q.gyear ?? (q.pro_num ? "" : thisYear),
    team: q.team,
    subteam: q.subteam,
    partner: q.partner,
    writer: q.writer,
    search: q.search,
    project: q.project,
    pro_num: q.pro_num,
    confirm: q.confirm,
  };
  const page = Math.max(1, Number(q.page) || 1);
  const [{ list, total }, writers] = await Promise.all([listPayments(f, me, (page - 1) * PER, PER), writerOptions()]);
  const params: Record<string, string> = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v ?? ""]));
  const back = "/payments" + qs({ ...params, page });
  const years = Array.from({ length: 6 }, (_, i) => String(Number(thisYear) - 4 + i));
  const mgmt = isMgmt(me);

  return (
    <>
      <div className="head"><h1>지급요청</h1></div>
      <Flash q={q} />
      <form className="panel filters" method="get">
        <label>년도
          <select name="gyear" defaultValue={f.gyear}>
            <option value="">전체</option>
            {years.map((y) => <option key={y}>{y}</option>)}
          </select>
        </label>
        {mgmt && (
          <>
            <label>국<select name="team" defaultValue={f.team ?? ""}><option value="">전체</option>{TEAMS.map((t) => <option key={t}>{t}</option>)}</select></label>
            <label>팀<select name="subteam" defaultValue={f.subteam ?? ""}><option value="">전체</option>{ALL_SUBTEAMS.map((t) => <option key={t}>{t}</option>)}</select></label>
          </>
        )}
        <label>업체<input name="partner" defaultValue={f.partner ?? ""} size={12} /></label>
        <label>등록자
          <select name="writer" defaultValue={f.writer ?? ""}>
            <option value="">전체</option>
            {writers.map((w) => <option key={w.neo_id} value={w.neo_id}>{w.neo_name}</option>)}
          </select>
        </label>
        <label>P.NO<input name="search" defaultValue={f.search ?? ""} size={6} inputMode="numeric" /></label>
        <label>행사명<input name="project" defaultValue={f.project ?? ""} size={14} /></label>
        <label>결재 구분
          <select name="confirm" defaultValue={f.confirm ?? ""}>
            <option value="">전체</option>
            <option value="K">팀장 미승인</option>
            <option value="A">관리팀 미승인</option>
            <option value="Y">대표 미승인</option>
          </select>
        </label>
        {f.pro_num && <input type="hidden" name="pro_num" value={f.pro_num} />}
        <button className="btn primary" type="submit">검색</button>
        <Link className="btn" href="/payments">초기화</Link>
      </form>
      <p className="muted">{total.toLocaleString()}건{f.pro_num ? ` · 프로젝트 #${f.pro_num}만 보는 중` : ""}</p>
      <div className="tbl-wrap">
        <table>
          <thead>
            <tr>
              <th>P.NO</th><th>행사명</th><th>업체(지급요청서)</th><th>등록일</th><th>행사일</th><th className="n">금액</th><th>지급희망일</th><th>등록자</th>
              <th className="c">팀장</th><th className="c">관리팀</th><th className="c">대표</th><th>결재</th>
            </tr>
          </thead>
          <tbody>
            {list.map((p) => (
              <tr key={p.num} className={p.REQ_CEO === "Y" ? "done" : undefined}>
                <td>{p.num}</td>
                <td className="wrap"><Link href={`/projects/${p.pro_num}/lines`}>{p.project_name}</Link></td>
                <td><Link href={`/payments/request?num=${p.num}`}>{p.com_name}</Link></td>
                <td>{(p.app_date ?? "").slice(0, 10)}</td>
                <td>{p.project_date}</td>
                <td className="n">{p.pay_money}</td>
                <td>{p.pay_date}</td>
                <td>{p.writer_name ?? p.pay_wirteid}</td>
                <td className="c"><Step v={p.REQ_MANAGER} p={p} />{(p.REQ_MANAGER ?? "").trim() === "Y" && p.REQ_MANAGER_NAME ? <small className="muted"> {p.REQ_MANAGER_NAME}</small> : null}</td>
                <td className="c"><Step v={p.REQ_ADMIN} p={p} /></td>
                <td className="c"><Step v={p.REQ_CEO} p={p} /></td>
                <td><PaymentButtons me={me} p={p} back={back} /></td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan={12} className="c muted">조건에 맞는 지급요청이 없습니다.</td></tr>}
          </tbody>
        </table>
      </div>
      <Pager base="/payments" page={page} total={total} per={PER} params={params} />
    </>
  );
}
