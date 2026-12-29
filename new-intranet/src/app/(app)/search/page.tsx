import Link from "next/link";
import type { ReactNode } from "react";
import { requireUser } from "@/lib/session";
import { qs, sp } from "@/lib/form";
import { won } from "@/lib/money";
import { projectDateLines, showDates } from "@/lib/dates";
import { listCode, shownName } from "@/lib/projectCode";
import { teamName } from "@/lib/roles";
import { canEditCardUse } from "@/lib/rules";
import { cardProjectOf, kindOf } from "@/lib/repo/cards";
import { SEARCH_MIN, searchAll } from "@/lib/repo/search";
import { orDash } from "@/components/Dash";
import { Flash } from "@/components/Flash";
import { PayLeadCells, PayMoneyCell, PayWriterCell } from "@/components/PayCells";
import { SearchBox } from "@/components/SearchBox";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "통합 검색" };

/** 묶음 하나: 이름·총 건수·「모두 보기」(같은 조건이 걸린 목록)와 표. 찾은 것이 없으면 묶음째 보이지 않는다 */
function Group({ name, total, href, head, children }: { name: string; total: number; href: string; head: ReactNode; children: ReactNode }) {
  if (!total) return null;
  return (
    <section>
      <h2>{name} <span className="count">{total.toLocaleString()}건</span> <Link className="btn small noprint" href={href} aria-label={`${name} 모두 보기`}>모두 보기</Link></h2>
      <div className="tbl-wrap m-cards">
        <table>
          <thead><tr>{head}</tr></thead>
          <tbody>{children}</tbody>
        </table>
      </div>
    </section>
  );
}

/** 전체 찾기(불편-82): 프로젝트·페이먼트·업체·법인카드를 한 번에. 볼 수 있는 자료만 나온다(repo/search) */
export default async function SearchPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireUser();
  const params = sp(await searchParams);
  const q = (params.q ?? "").slice(0, 100).trim();
  const found = await searchAll(q, me);
  const none = found && !found.projects.total && !found.payments.total && !found.partners.total && !found.cards.total;
  const back = "/search" + qs({ q });
  return (
    <div className="m-page inbox">
      <div className="head"><h1>통합 검색</h1></div>
      <Flash q={params} />
      <SearchBox q={q} label="검색어" />
      <p className="muted">프로젝트(행사명·번호·클라이언트), 페이먼트(업체·행사명·P.NO·금액), 업체(업체명·담당자·예금주), 법인카드(사용자·업체·사용 내용·금액)를 모든 연도에서 검색합니다. 금액은 정확히 일치하는 건만 검색합니다.</p>
      {!found && <p role="status">{q ? `${SEARCH_MIN}글자 이상 입력해 주세요.` : "검색어를 입력하고 「검색」을 눌러 주세요."}</p>}
      {none && <p role="status">「{q}」에 맞는 자료가 없습니다.</p>}
      {found && (
        <>
          <Group name="프로젝트" {...found.projects} head={<><th>번호</th><th>클라이언트</th><th>행사일</th><th>행사명</th><th>팀</th></>}>
            {found.projects.list.map((p) => (
              <tr key={p.pro_num}>
                <td className="nowrap code m-no" data-l="번호">{listCode(p.project_name).code || "-"}</td>
                <td className="m-client">{p.client_kor}</td>
                <td className="dates m-date">{projectDateLines(p.project_date).map((d, i) => <span key={i}>{d}</span>)}</td>
                <td className="wrap name m-title"><Link href={`/projects/${p.pro_num}/edit`}>{shownName(p.project_name)}</Link></td>
                <td className="nowrap" data-l="팀">{teamName(p.subteam)}</td>
              </tr>
            ))}
          </Group>
          <Group name="페이먼트" {...found.payments} head={<><th>P.NO</th><th>행사명</th><th className="co">업체(페이먼트)</th><th>등록일</th><th>행사일</th><th className="n">금액</th><th>등록자</th></>}>
            {found.payments.list.map((p) => <tr key={p.num}><PayLeadCells p={p} /><PayMoneyCell p={p} /><PayWriterCell p={p} /></tr>)}
          </Group>
          <Group name="업체" {...found.partners} head={<><th>업체명</th><th>담당자</th><th>전화</th></>}>
            {found.partners.list.map((p) => (
              <tr key={p.num}>
                <td className="wrap m-title"><Link href={"/partners" + qs({ q: p.company })}>{p.company || "(업체명 없음)"}</Link></td>
                <td data-l="담당자">{orDash(p.contact_name)}</td>
                <td className="nowrap" data-l="전화">{orDash(p.contact_phone)}</td>
              </tr>
            ))}
          </Group>
          <Group name="법인카드" {...found.cards} head={<><th>구분</th><th>사용일</th><th>업체</th><th>사용자</th><th>행사명</th><th className="n">금액</th><th>사용 내용</th></>}>
            {found.cards.list.map((c) => (
              <tr key={c.num}>
                <td className="nowrap m-no">{kindOf(c.gubun) || "행사"}</td>
                <td className="nowrap" data-l="사용일">{showDates(c.used_date)}</td>
                <td className="wrap m-title">{canEditCardUse(me, c, cardProjectOf(c)) ? <Link href={`/cards/${c.num}/edit${qs({ back })}`}>{c.used_reason || "(업체 없음)"}</Link> : c.used_reason}</td>
                <td className="nowrap" data-l="사용자">{c.used_name}</td>
                <td className="wrap m-full" data-l="행사명">{c.project_name ?? c.event_tit}</td>
                <td className="n m-money"><span className="amt">{won(c.used_money)}</span></td>
                <td className="wrap m-full" data-l="사용 내용">{c.used_remark}</td>
              </tr>
            ))}
          </Group>
        </>
      )}
    </div>
  );
}
