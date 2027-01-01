import { PartnerNames } from "@/components/PartnerNames";
import { namesList } from "@/lib/namesFrom";
import { ListCols } from "@/components/ListCols";
import { verOf } from "@/lib/ver";
import { DateInput } from "@/components/DateInput";
import Link from "next/link";
import { canSeeProject, choiceOf, teamChoices } from "@/lib/roles";
import { eventDateOf, kstYear, showDate, showDates, toIso } from "@/lib/dates";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { idOf, qs, sp, withMsg } from "@/lib/form";
import { won, cases } from "@/lib/money";
import { canDeleteCardUse, canEditCardUse, projectLocked } from "@/lib/rules";
import { cardDeleteAsk, CARD_EVENT_LABEL, CARD_ITEM_MAX, CARD_RETURN } from "@/lib/cardKinds";
import { CARD_GENERAL, CARD_SORT, cardDeleteSeen, cardProjectOf, cardTeamOptions, cardUserOptions, cardWriterOptions, cardYearOptions, kindOf, countReturned, listCardUses, type CardFilter } from "@/lib/repo/cards";
import { listCards } from "@/lib/repo/masters";
import { getProject } from "@/lib/repo/projects";
import { GoneOption } from "@/components/GoneOption";
import { Flash } from "@/components/Flash";
import { Pager } from "@/components/Pager";
import { getSettings } from "@/lib/settings";
import { firstYear, readYear } from "@/lib/settingsRules";
import { removeCardUse } from "./actions";
import { DelButton } from "@/components/DelButton";
import { SortTh, type SortCtx } from "@/components/SortTh";
import { parseSort, sortParams } from "@/lib/sort";
import { ListTabs } from "@/components/ListTabs";
import { FilterFold } from "@/components/FilterFold";
import { AnyNote } from "@/components/AnyNote";
import { ActionForm } from "@/components/ActionForm";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "법인카드 사용" };


/** 법인카드 사용 내역 (옛 card/index) */
export default async function CardsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireUser();
  const q = sp(await searchParams);
  const PER = (await getSettings()).perCards;
  const thisYear = kstYear();
  const first = firstYear(thisYear);
  const f: Omit<CardFilter, "nums"> = {
    // 연도(사용일 기준): 처음 열면 사용일이나 등록일이 올해인 것(first), 「전체」는 all.
    // 기간을 넣었으면 연도 칸과 상관없이 모든 해에서 찾는다. 돌아온 내역·한 행사의 내역은 처음 열 때만 모든 해이고, 연도를 고르면 그 해만 본다 (프로젝트·페이먼트 목록과 같게)
    year: toIso(q.start_date) || toIso(q.end_date) ? "all" : q.year === undefined ? (q.returned === "1" || idOf(q.event_num) ? "all" : first) : readYear(q.year) ? q.year : "all",
    event_num: idOf(q.event_num) ? String(idOf(q.event_num)) : undefined,
    team: q.team,
    date_type: q.date_type,
    start_date: toIso(q.start_date) || undefined,
    end_date: toIso(q.end_date) || undefined,
    search: q.search,
    text: q.text,
    user: q.user,
    writer: q.writer,
    card: q.card?.trim(),
    returned: q.returned === "1" ? "1" : undefined,
    money: q.money,
    mine: q.view === "mine" || undefined,
    any: q.any,
    kind: q.kind === "event" || (CARD_GENERAL as readonly string[]).includes(q.kind ?? "") ? q.kind : undefined,
  };
  const sort = parseSort(q, CARD_SORT);
  const page = Math.min(100000, Math.max(1, Math.floor(Number(q.page)) || 1));
  const [{ list, total, money }, cards, teams, users, writers, years, eventRaw, waiting] = await Promise.all([
    listCardUses(f, me, (page - 1) * PER, PER, sort),
    listCards(),
    cardTeamOptions(me),
    cardUserOptions(me),
    cardWriterOptions(me),
    cardYearOptions(me, thisYear, readYear(f.year)?.year),
    f.event_num ? getProject(Number(f.event_num)) : undefined,
    f.returned ? 0 : countReturned(me),
  ]);
  // 볼 수 없는 프로젝트 번호로 들어오면 「#번호만 보는 중」처럼 그 번호가 있는 듯 보이지 않게, 권한 안내와 함께 전체 목록으로 보낸다
  if (eventRaw && !canSeeProject(me, eventRaw)) redirect(withMsg("/cards", "이 프로젝트를 볼 권한이 없습니다.", "error"));
  // 볼 수 없는 프로젝트는 이름도 보여 주지 않는다
  const event = eventRaw && canSeeProject(me, eventRaw) ? eventRaw : undefined;
  const params: Record<string, string> = Object.fromEntries(Object.entries({ ...f, mine: "", view: f.mine ? "mine" : "", ...sortParams(sort) }).map(([k, v]) => [k, v ?? ""]));
  const sc: SortCtx = { base: "/cards", params, sort };
  const lastPage = Math.max(1, Math.ceil(total / PER));
  if (page > lastPage) redirect("/cards" + qs({ ...params, page: lastPage, msg: q.msg, error: q.error, showline: q.showline }));
  const back = "/cards" + qs({ ...params, page });
  const filtered = Object.entries(f).some(([k, v]) => (k === "mine" ? false : k === "year" ? v !== first : k !== "date_type" && v));
  const yearOnly = f.year === first; // 처음 연 그대로 올해만 보는 중
  const teamOptions = teamChoices([], [...teams, f.team]); // 같은 팀(대소문자·빈칸만 다름)은 한 번만
  const eventLocked = !!event && projectLocked(event);
  // 방금 등록·수정한 내역이 지금 보는 쪽에 없으면 맨 위에 함께 보인다(건수·합계·줄 번호에는 넣지 않는다). 안내가 사라진 주소에는 showline 이 없다
  const justSaved = (q.showline ?? "").split(",").map(idOf).filter((n) => n && !list.some((c) => c.num === n)).slice(0, CARD_ITEM_MAX);
  const extra = justSaved.length ? (await listCardUses({ nums: justSaved }, me, 0, justSaved.length)).list : [];
  const delVer = await cardDeleteSeen([...extra, ...list].filter((c) => canDeleteCardUse(me, c, cardProjectOf(c))));
  return (
    <div className="m-page">
      <div className="head">
        <h1>법인카드 사용</h1>
        <Link className="btn primary" href={`/cards/new${qs({ event_num: eventLocked ? undefined : f.event_num, back })}`}>사용 등록</Link>
      </div>
      <Flash q={q} />
      {waiting > 0 && (
        <div className="flash" role="status">프로젝트를 다시 선택해야 하는 법인카드 사용이 {waiting}건 있습니다. 프로젝트 등록자가 「{CARD_RETURN}」으로 반환했습니다. <Link href="/cards?returned=1">반환된 내역 보기</Link></div>
      )}
      <ListTabs base="/cards" view={f.mine ? "mine" : "all"} year={{ year: f.year !== first ? f.year : undefined }} mine={{ view: "mine" }} />
      <FilterFold on={filtered}>
      <form className="panel filters one" method="get">
        <label>연도<select name="year" defaultValue={f.year}><option value="all">전체</option><option value={first}>{thisYear} + 올해 등록</option>{years.map((y) => <option key={y} value={y}>{y}</option>)}</select></label>
        <label>구분<select name="kind" defaultValue={f.kind ?? ""}><option value="">전체</option><option value="event">{CARD_EVENT_LABEL}</option>{CARD_GENERAL.map((k) => <option key={k} value={k}>{k}</option>)}</select></label>
        <label>사용한 팀<select name="team" defaultValue={choiceOf(teamOptions, f.team)}><option value="">전체</option>{teamOptions.map((t) => <option key={t} value={t}>{t}</option>)}</select></label>
        <label>날짜 기준<select name="date_type" defaultValue={f.date_type ?? "used_date"}><option value="used_date">사용일</option><option value="app_date">등록일</option></select></label>
        <label>기간 시작<DateInput name="start_date" defaultValue={f.start_date ?? ""} /></label>
        <label>기간 끝<DateInput name="end_date" defaultValue={f.end_date ?? ""} /></label>
        <label>행사명<input name="search" defaultValue={f.search ?? ""} size={14} maxLength={100} /></label>
        <label>업체·사용 내용<input name="text" defaultValue={f.text ?? ""} data-list={namesList("cards")} size={14} maxLength={100} /></label>
        <PartnerNames from="cards" />
        <label>금액<input name="money" defaultValue={f.money ?? ""} size={10} maxLength={20} inputMode="numeric" pattern="[0-9０-９,，\-－\s]*원?" title="숫자와 쉼표만 입력해 주세요. 입력한 금액과 일치하는 건을 검색합니다." /></label>
        <label>사용자<select name="user" defaultValue={f.user ?? ""}><option value="">전체</option>{[...new Set([...users, f.user ?? ""].filter(Boolean))].map((u) => <option key={u} value={u}>{u}</option>)}</select></label>
        <label>등록자<select name="writer" defaultValue={f.writer ?? ""}><option value="">전체</option>{[...new Set([...writers, f.writer ?? ""].filter(Boolean))].map((u) => <option key={u} value={u}>{u}</option>)}</select></label>
        <label>카드<select name="card" defaultValue={f.card ?? ""}><option value="">전체</option><GoneOption value={f.card ?? ""} list={cards.map((c) => (c.card_num ?? "").trim())} name={`${f.card} (보유 법인카드에 없음)`} saved />{cards.map((c) => <option key={c.num} value={(c.card_num ?? "").trim()}>{c.card_name}{c.stopped ? " (사용 중지)" : ""}</option>)}</select></label>
        {f.mine && <input type="hidden" name="view" value="mine" />}
        {f.event_num && <input type="hidden" name="event_num" value={f.event_num} />}
        {f.returned && <input type="hidden" name="returned" value="1" />}
        {f.any && <input type="hidden" name="any" value={f.any} />}
        {sort && <><input type="hidden" name="sort" value={sort.key} /><input type="hidden" name="dir" value={sort.dir} /></>}
        <button className="btn primary" type="submit">검색</button>
        <Link className="btn" href="/cards">초기화</Link>
        <span className="f-count"><b>{cases(total)}</b><span>합계 <b>{won(money)}</b></span></span>
      </form>
      </FilterFold>
      <AnyNote base="/cards" params={params} />
      {/* 건수·합계는 PC에서 검색 조건 줄 끝에, 휴대폰에서는 예전처럼 아래 칸에 보인다 */}
      <div className={f.event_num || f.returned ? "stats" : "stats f-count-m"}>
        <div className="stat f-count-m"><span>건수</span><b>{cases(total)}</b></div>
        <div className="stat f-count-m"><span>사용 금액 합계</span><b>{won(money)}</b></div>
        {f.returned && (
          <div className="stat">
            <span>반환된 내역</span>
            <b>프로젝트를 다시 선택해야 하는 내역만 표시 중 <Link href="/cards">전체 보기</Link></b>
          </div>
        )}
        {f.event_num && (
          <div className="stat">
            <span>프로젝트</span>
            <b>{event?.project_name ?? `#${f.event_num}`}만 표시 중 <Link href="/cards">전체 보기</Link></b>
          </div>
        )}
      </div>
      <div className="tbl-wrap tbl-cyan m-cards m-carduses">
        <table className="cols-cards">
          <ListCols of="cards" />
          <thead>
            <tr>
              <th>번호</th>
              <SortTh k="kind" ctx={sc}>구분</SortTh>
              <SortTh k="cate" ctx={sc} className="l">대분류</SortTh>
              <SortTh k="cate2" ctx={sc} className="l">소분류</SortTh>
              <SortTh k="used" ctx={sc}>사용일</SortTh>
              <SortTh k="company" ctx={sc} className="l">업체</SortTh>
              <SortTh k="card" ctx={sc}>카드</SortTh>
              <SortTh k="writer" ctx={sc}>등록자</SortTh>
              <SortTh k="user" ctx={sc}>사용자</SortTh>
              <SortTh k="edate" ctx={sc}>행사일</SortTh>
              <SortTh k="event" ctx={sc} className="l">행사명</SortTh>
              <SortTh k="money" ctx={sc} className="n">금액</SortTh>
              <th className="l">사용 내용</th>
              <th className="print-drop">삭제</th>
            </tr>
          </thead>
          <tbody>
            {[...extra, ...list].map((c, i) => {
              const flags = cardProjectOf(c);
              const canEdit = canEditCardUse(me, c, flags);
              return (
                <tr key={c.num}>
                  <td className="m-hide keep code">{i < extra.length ? null : total - (page - 1) * PER - (i - extra.length)}</td>
                  <td className="nowrap m-no">{kindOf(c.gubun) ? <span className="chip info">{kindOf(c.gubun)}</span> : "행사"}</td>
                  <td className={c.cate1_name ? "wrap" : "wrap m-hide"} data-l="대분류">{c.cate1_name}</td><td className={c.cate2_name ? "wrap" : "wrap m-hide"} data-l="소분류">{c.cate2_name}</td><td className="nowrap" data-l="사용일">{showDates(c.used_date)}{c.app_date ? <span className="sub reg"><span className="sr">등록일 </span>{showDate(c.app_date)}</span> : null}</td>
                  <td className="wrap m-title ev">{canEdit ? <Link href={`/cards/${c.num}/edit${qs({ back })}`}>{c.used_reason || "(업체 없음)"}</Link> : c.used_reason}</td>
                  <td data-l="카드">{cards.find((k) => (k.card_num ?? "").trim() === (c.card_gbn ?? "").trim())?.card_name ?? c.card_gbn}</td>
                  <td className="nowrap name-cell" data-l="등록자">{c.writer}</td><td className="nowrap name-cell" data-l="사용자">{c.used_name}</td><td className="nowrap" data-l="행사일">{showDates(c.project_name != null ? eventDateOf(c.project_date) : c.event_date)}</td>
                  <td className="wrap m-full ev" data-l="행사명">{c.project_num ? <Link className="one-line" href={`/projects/${c.project_num}/lines`} title={c.project_name ?? c.event_tit ?? undefined}>{c.project_name ?? c.event_tit}</Link> : c.event_tit ? <span className="one-line" title={c.event_tit}>{c.event_tit}</span> : null}
                    {c.returned_by !== null && <span className="sub"><span className="chip bad">반환</span> ({c.returned_by}) {canEdit && <Link className="print-drop" href={`/cards/${c.num}/edit${qs({ back })}`}>프로젝트 다시 선택</Link>}</span>}
                  </td>
                  <td className="n m-money"><span className="amt">{won(c.used_money)}</span></td>
                  <td className="wrap m-full" data-l="사용 내용">{c.used_remark}</td>
                  <td className="m-del print-drop">
                    {delVer.has(c.num) && (
                      <ActionForm action={removeCardUse} ver={delVer.get(c.num) ?? ""}>
                        <input type="hidden" name="num" value={c.num} />
                        <input type="hidden" name="back" value={back} />
                        <DelButton message={cardDeleteAsk(c) + (c.event_num ? " 프로젝트 실행가에 포함된 금액도 함께 제외됩니다." : "")} what={`${c.used_reason ?? ""} 사용 내역`.trim()} />
                      </ActionForm>
                    )}
                  </td>
                </tr>
              );
            })}
            {!list.length && !extra.length && <tr><td colSpan={14} className="c muted m-full">{filtered ? `조건에 맞는 사용 내역이 없습니다. ${yearOnly ? "올해 사용일만 검색했습니다. 연도를 「전체」로 바꾸거나 " : ""}「초기화」를 눌러 검색 조건을 해제해 보세요.` : "올해 사용한 내역이 없습니다. 지난해 내역은 연도를 「전체」로 바꿔 검색해 주세요."}</td></tr>}
          </tbody>
        </table>
      </div>
      <Pager base="/cards" page={page} total={total} per={PER} params={params} />
    </div>
  );
}
