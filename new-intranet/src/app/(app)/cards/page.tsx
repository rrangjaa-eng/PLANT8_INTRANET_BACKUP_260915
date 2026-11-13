import Link from "next/link";
import { requireUser } from "@/lib/session";
import { qs, sp, won } from "@/lib/form";
import { SUBTEAMS } from "@/lib/roles";
import { canDeleteCardUse, canEditCardUse } from "@/lib/rules";
import { listCardUses, type CardFilter } from "@/lib/repo/cards";
import { listCards } from "@/lib/repo/masters";
import { Flash } from "@/components/Flash";
import { Pager } from "@/components/Pager";
import { ConfirmButton } from "@/components/Confirm";
import { removeCardUse } from "./actions";

const PER = 20;

/** 법인카드 사용 내역 (옛 card/index) */
export default async function CardsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireUser();
  const q = sp(await searchParams);
  const f: CardFilter = {
    event_num: q.event_num,
    team: q.team,
    date_type: q.date_type,
    start_date: q.start_date,
    end_date: q.end_date,
    search: q.search,
    card: q.card,
  };
  const page = Math.max(1, Number(q.page) || 1);
  const [{ list, total, money }, cards] = await Promise.all([listCardUses(f, (page - 1) * PER, PER), listCards()]);
  const params: Record<string, string> = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v ?? ""]));
  const back = "/cards" + qs({ ...params, page });
  return (
    <>
      <div className="head">
        <h1>법인카드 사용</h1>
        <Link className="btn primary" href={`/cards/new${f.event_num ? `?event_num=${f.event_num}` : ""}`}>사용 등록</Link>
      </div>
      <Flash q={q} />
      <form className="panel filters" method="get">
        <label>팀<select name="team" defaultValue={f.team ?? ""}><option value="">전체</option>{[...SUBTEAMS, "관리팀"].map((t) => <option key={t}>{t}</option>)}</select></label>
        <label>날짜 기준<select name="date_type" defaultValue={f.date_type ?? "used_date"}><option value="used_date">사용일</option><option value="app_date">등록일</option></select></label>
        <label>from<input type="date" name="start_date" defaultValue={f.start_date ?? ""} /></label>
        <label>to<input type="date" name="end_date" defaultValue={f.end_date ?? ""} /></label>
        <label>행사명<input name="search" defaultValue={f.search ?? ""} size={14} /></label>
        <label>카드<select name="card" defaultValue={f.card ?? ""}><option value="">전체</option>{cards.map((c) => <option key={c.num} value={c.card_num ?? ""}>{c.card_name}</option>)}</select></label>
        {f.event_num && <input type="hidden" name="event_num" value={f.event_num} />}
        <button className="btn primary" type="submit">검색</button>
        <Link className="btn" href="/cards">초기화</Link>
      </form>
      <div className="stats">
        <div className="stat"><span>건수</span><b>{total.toLocaleString()}건</b></div>
        <div className="stat"><span>사용 금액 합계</span><b>{won(money)}</b></div>
        {f.event_num && <div className="stat"><span>행사</span><b>#{f.event_num}만 보는 중</b></div>}
      </div>
      <div className="tbl-wrap tbl-cyan">
        <table>
          <thead>
            <tr><th>번호</th><th>대분류</th><th>소분류</th><th>사용일</th><th>사용 내용</th><th>카드</th><th>등록자</th><th>사용자</th><th>행사일</th><th>행사명</th><th className="n">금액</th><th>비고</th><th>관리</th></tr>
          </thead>
          <tbody>
            {list.map((c, i) => {
              const flags = c.event_num ? { writeid: null, confirm_manager: c.confirm_manager, confirm_kuckjang: c.confirm_kuckjang, confirm_admin: c.confirm_admin, confirm_ceo: c.confirm_ceo } : null;
              const canEdit = canEditCardUse(me, c, flags);
              return (
                <tr key={c.num}>
                  <td>{total - (page - 1) * PER - i}</td>
                  <td>{c.cate1_name}</td><td>{c.cate2_name}</td><td>{c.used_date}</td>
                  <td className="wrap">{canEdit ? <Link href={`/cards/${c.num}/edit`}>{c.used_reason}</Link> : c.used_reason}</td>
                  <td>{cards.find((k) => k.card_num === c.card_gbn)?.card_name ?? c.card_gbn}</td>
                  <td>{c.writer}</td><td>{c.used_name}</td><td>{c.event_date}</td>
                  <td className="wrap"><Link href={`/projects/${c.event_num}/lines`}>{c.event_tit}</Link></td>
                  <td className="n">{won(c.used_money)}</td>
                  <td className="wrap">{c.used_remark}</td>
                  <td>
                    {canDeleteCardUse(me, c, flags) && (
                      <form action={removeCardUse}>
                        <input type="hidden" name="num" value={c.num} />
                        <input type="hidden" name="back" value={back} />
                        <ConfirmButton message="삭제하시겠습니까? 프로젝트 실행가에서도 빠집니다." className="btn small danger">삭제</ConfirmButton>
                      </form>
                    )}
                  </td>
                </tr>
              );
            })}
            {!list.length && <tr><td colSpan={13} className="c muted">등록된 내용이 없습니다.</td></tr>}
          </tbody>
        </table>
      </div>
      <Pager base="/cards" page={page} total={total} per={PER} params={params} />
    </>
  );
}
