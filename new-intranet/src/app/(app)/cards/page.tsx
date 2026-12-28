import { DateInput } from "@/components/DateInput";
import Link from "next/link";
import { canSeeProject, choiceOf, teamChoices } from "@/lib/roles";
import { eventDateOf, kstYear, showDates, toIso } from "@/lib/dates";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { idOf, qs, sp, withMsg } from "@/lib/form";
import { won } from "@/lib/money";
import { canDeleteCardUse, canEditCardUse, projectLocked } from "@/lib/rules";
import { CARD_EVENT_LABEL } from "@/lib/cardKinds";
import { CARD_GENERAL, CARD_SORT, cardTeamOptions, cardUserOptions, cardYearOptions, kindOf, listCardUses, type CardFilter } from "@/lib/repo/cards";
import { listCards } from "@/lib/repo/masters";
import { getProject } from "@/lib/repo/projects";
import { Flash } from "@/components/Flash";
import { Pager } from "@/components/Pager";
import { getSettings } from "@/lib/settings";
import { removeCardUse } from "./actions";
import { DelButton } from "@/components/DelButton";
import { SortTh, type SortCtx } from "@/components/SortTh";
import { parseSort, sortParams } from "@/lib/sort";
import { ListTabs } from "@/components/ListTabs";
import { FilterFold } from "@/components/FilterFold";
import { ActionForm } from "@/components/ActionForm";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "법인카드 사용" };


/** 법인카드 사용 내역 (옛 card/index) */
export default async function CardsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireUser();
  const q = sp(await searchParams);
  const PER = (await getSettings()).perCards;
  const thisYear = kstYear();
  const f: CardFilter = {
    // 연도(사용일 기준): 처음 열면 올해, 「전체」는 all.
    // 한 행사의 내역만 보거나 기간을 넣었으면 연도 칸과 상관없이 모든 해에서 찾는다 (프로젝트·페이먼트 목록과 같게)
    year: idOf(q.event_num) || toIso(q.start_date) || toIso(q.end_date) ? "all" : q.year === undefined ? String(thisYear) : /^\d{4}$/.test(q.year) ? q.year : "all",
    event_num: idOf(q.event_num) ? String(idOf(q.event_num)) : undefined,
    team: q.team,
    date_type: q.date_type,
    start_date: toIso(q.start_date) || undefined,
    end_date: toIso(q.end_date) || undefined,
    search: q.search,
    text: q.text,
    user: q.user,
    card: q.card,
    money: q.money,
    mine: q.view === "mine" || undefined,
    kind: q.kind === "event" || (CARD_GENERAL as readonly string[]).includes(q.kind ?? "") ? q.kind : undefined,
  };
  const sort = parseSort(q, CARD_SORT);
  const page = Math.min(100000, Math.max(1, Math.floor(Number(q.page)) || 1));
  const [{ list, total, money }, cards, teams, users, years, eventRaw] = await Promise.all([
    listCardUses(f, me, (page - 1) * PER, PER, sort),
    listCards(),
    cardTeamOptions(me),
    cardUserOptions(me),
    cardYearOptions(me, thisYear, f.year === "all" ? undefined : f.year),
    f.event_num ? getProject(Number(f.event_num)) : undefined,
  ]);
  // 볼 수 없는 프로젝트 번호로 들어오면 「#번호만 보는 중」처럼 그 번호가 있는 듯 보이지 않게, 권한 안내와 함께 전체 목록으로 보낸다
  if (eventRaw && !canSeeProject(me, eventRaw)) redirect(withMsg("/cards", "이 프로젝트를 볼 권한이 없습니다.", "error"));
  // 볼 수 없는 프로젝트는 이름도 보여 주지 않는다
  const event = eventRaw && canSeeProject(me, eventRaw) ? eventRaw : undefined;
  const params: Record<string, string> = Object.fromEntries(Object.entries({ ...f, mine: "", view: f.mine ? "mine" : "", ...sortParams(sort) }).map(([k, v]) => [k, v ?? ""]));
  const sc: SortCtx = { base: "/cards", params, sort };
  const lastPage = Math.max(1, Math.ceil(total / PER));
  if (page > lastPage) redirect("/cards" + qs({ ...params, page: lastPage, msg: q.msg, error: q.error }));
  const back = "/cards" + qs({ ...params, page });
  const filtered = Object.entries(f).some(([k, v]) => (k === "mine" ? false : k === "year" ? v !== String(thisYear) : v && v !== "used_date"));
  const teamOptions = teamChoices([], [...teams, f.team]); // 같은 팀(대소문자·빈칸만 다름)은 한 번만
  const eventLocked = !!event && projectLocked(event);
  /** 사용 내역에 묶인 프로젝트의 승인 상태(고치기·지우기 권한을 가른다) */
  const flagsOf = (c: (typeof list)[number]) => (c.project_num != null ? { writeid: null, subteam: c.project_subteam, common_project: c.project_common, confirm_manager: c.confirm_manager, confirm_kuckjang: c.confirm_kuckjang, confirm_admin: c.confirm_admin, confirm_ceo: c.confirm_ceo } : null);
  // 지울 수 있는 줄이 하나도 없으면 「삭제」 칸째 그리지 않는다(균형-06)
  const delCol = list.some((c) => canDeleteCardUse(me, c, flagsOf(c)));
  return (
    <div className="m-page">
      <div className="head">
        <h1>법인카드 사용</h1>
        <Link className="btn primary" href={`/cards/new${f.event_num && !eventLocked ? `?event_num=${f.event_num}` : ""}`}>사용 등록</Link>
      </div>
      <Flash q={q} />
      <ListTabs base="/cards" view={f.mine ? "mine" : "all"} year={{ year: q.year && f.year !== String(thisYear) ? f.year : undefined }} mine={{ view: "mine" }} />
      <FilterFold on={filtered}>
      <form className="panel filters one" method="get">
        <label>연도<select name="year" defaultValue={f.year}><option value="all">전체</option>{years.map((y) => <option key={y}>{y}</option>)}</select></label>
        <label>구분<select name="kind" defaultValue={f.kind ?? ""}><option value="">전체</option><option value="event">{CARD_EVENT_LABEL}</option>{CARD_GENERAL.map((k) => <option key={k}>{k}</option>)}</select></label>
        <label>사용한 팀<select name="team" defaultValue={choiceOf(teamOptions, f.team)}><option value="">전체</option>{teamOptions.map((t) => <option key={t}>{t}</option>)}</select></label>
        <label>날짜 기준<select name="date_type" defaultValue={f.date_type ?? "used_date"}><option value="used_date">사용일</option><option value="app_date">등록일</option></select></label>
        <label>기간 시작<DateInput name="start_date" defaultValue={f.start_date ?? ""} /></label>
        <label>기간 끝<DateInput name="end_date" defaultValue={f.end_date ?? ""} /></label>
        <label>행사명<input name="search" defaultValue={f.search ?? ""} size={14} maxLength={100} /></label>
        <label>업체·사용 내용<input name="text" defaultValue={f.text ?? ""} size={14} maxLength={100} /></label>
        <label>금액<input name="money" defaultValue={f.money ?? ""} size={10} maxLength={20} inputMode="numeric" pattern="[0-9０-９,，\-－\s]*원?" title="숫자와 쉼표만 적어 주세요. 적은 금액과 똑같은 건을 찾습니다." /></label>
        <label>사용자<select name="user" defaultValue={f.user ?? ""}><option value="">전체</option>{[...new Set([...users, f.user ?? ""].filter(Boolean))].map((u) => <option key={u}>{u}</option>)}</select></label>
        <label>카드<select name="card" defaultValue={f.card ?? ""}><option value="">전체</option>{cards.map((c) => <option key={c.num} value={c.card_num ?? ""}>{c.card_name}{c.stopped ? " (사용 중지)" : ""}</option>)}</select></label>
        {f.mine && <input type="hidden" name="view" value="mine" />}
        {f.event_num && <input type="hidden" name="event_num" value={f.event_num} />}
        {sort && <><input type="hidden" name="sort" value={sort.key} /><input type="hidden" name="dir" value={sort.dir} /></>}
        <button className="btn primary" type="submit">검색</button>
        <Link className="btn" href="/cards">초기화</Link>
        <span className="f-count"><b>{total.toLocaleString()}건</b><span>합계 <b>{won(money)}</b></span></span>
      </form>
      </FilterFold>
      {/* 건수·합계는 PC에서 검색 조건 줄 끝에, 휴대폰에서는 예전처럼 아래 칸에 보인다 */}
      <div className={f.event_num ? "stats" : "stats f-count-m"}>
        <div className="stat f-count-m"><span>건수</span><b>{total.toLocaleString()}건</b></div>
        <div className="stat f-count-m"><span>사용 금액 합계</span><b>{won(money)}</b></div>
        {f.event_num && (
          <div className="stat">
            <span>프로젝트</span>
            <b>{event?.project_name ?? `#${f.event_num}`}만 보는 중 <Link href="/cards">전체 보기</Link></b>
          </div>
        )}
      </div>
      <div className="tbl-wrap tbl-cyan m-cards m-carduses">
        <table>
          <thead>
            <tr>
              <th>번호</th>
              <SortTh k="kind" ctx={sc}>구분</SortTh>
              <SortTh k="cate" ctx={sc}>대분류<br /><span className="sub">소분류</span></SortTh>
              <SortTh k="used" ctx={sc}>사용일</SortTh>
              <SortTh k="company" ctx={sc}>업체</SortTh>
              <SortTh k="card" ctx={sc}>카드</SortTh>
              <SortTh k="writer" ctx={sc}>등록자</SortTh>
              <SortTh k="user" ctx={sc}>사용자</SortTh>
              <SortTh k="edate" ctx={sc}>행사일</SortTh>
              <SortTh k="event" ctx={sc}>행사명</SortTh>
              <SortTh k="money" ctx={sc} className="n">금액</SortTh>
              <th>사용 내용</th>
              {delCol && <th className="print-drop">삭제</th>}
            </tr>
          </thead>
          <tbody>
            {list.map((c, i) => {
              const flags = flagsOf(c);
              const canEdit = canEditCardUse(me, c, flags);
              return (
                <tr key={c.num}>
                  <td className="m-hide">{total - (page - 1) * PER - i}</td>
                  <td className="nowrap m-no">{kindOf(c.gubun) ? <span className="chip info">{kindOf(c.gubun)}</span> : "행사"}</td>
                  <td data-l="분류">{c.cate1_name}{c.cate2_name ? <span className="sub">{c.cate2_name}</span> : null}</td><td className="nowrap" data-l="사용일">{showDates(c.used_date)}</td>
                  <td className="wrap m-title">{canEdit ? <Link href={`/cards/${c.num}/edit${qs({ back })}`}>{c.used_reason || "(업체 없음)"}</Link> : c.used_reason}</td>
                  <td data-l="카드">{cards.find((k) => k.card_num === c.card_gbn)?.card_name ?? c.card_gbn}</td>
                  <td className="nowrap" data-l="등록자">{c.writer}</td><td className="nowrap" data-l="사용자">{c.used_name}</td><td className="nowrap" data-l="행사일">{showDates(c.project_name != null ? eventDateOf(c.project_date) : c.event_date)}</td>
                  <td className="wrap m-full" data-l="행사명">{c.event_num ? <Link href={`/projects/${c.event_num}/lines`}>{c.project_name ?? c.event_tit}</Link> : c.event_tit}</td>
                  <td className="n m-money"><span className="amt">{won(c.used_money)}</span></td>
                  <td className="wrap m-full" data-l="사용 내용">{c.used_remark}</td>
                  {delCol && <td className="m-del print-drop">
                    {canDeleteCardUse(me, c, flags) && (
                      <ActionForm action={removeCardUse}>
                        <input type="hidden" name="num" value={c.num} />
                        <input type="hidden" name="back" value={back} />
                        <DelButton message={c.event_num ? "삭제하시겠습니까? 프로젝트 실행가에서도 빠집니다." : "삭제하시겠습니까?"} what={`${c.used_reason ?? ""} 사용 내역`.trim()} />
                      </ActionForm>
                    )}
                  </td>}
                </tr>
              );
            })}
            {!list.length && <tr><td colSpan={delCol ? 13 : 12} className="c muted m-full">{filtered ? "조건에 맞는 사용 내역이 없습니다. 「초기화」를 눌러 조건을 지워 보세요." : "등록된 사용 내역이 없습니다."}</td></tr>}
          </tbody>
        </table>
      </div>
      <Pager base="/cards" page={page} total={total} per={PER} params={params} />
    </div>
  );
}
