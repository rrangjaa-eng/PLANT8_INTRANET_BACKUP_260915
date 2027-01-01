import { EventName } from "@/components/EventName";
import Link from "next/link";
import { requireUser } from "@/lib/session";
import { canSeeProject, isAdminTeam, type Member } from "@/lib/roles";
import { getSettings } from "@/lib/settings";
import { snapshot } from "@/lib/db";
import { qs, sp, idOf } from "@/lib/form";
import { won } from "@/lib/money";
import { showDate } from "@/lib/dates";
import { moveStateOf, moveUrl } from "@/lib/reserveRules";
import { cutoverDone } from "@/lib/cutover";
import { clientSums, ledgerTotals, listReserves, manualReserveLines, orphanCounts, projectSums } from "@/lib/repo/reserve";
import { ReserveState } from "@/components/ReserveState";
import { SegTabs } from "@/components/SegTabs";
import { LinkWait } from "@/components/LinkWait";
import { Flash } from "@/components/Flash";
import { ProjName, ReserveClosed } from "./parts";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "리저브" };

type Tab = "client" | "each" | "project" | "manual";

/**
 * 리저브: 클라이언트별 · PO별(PO별 리저브) · 프로젝트별. 숫자는 모두 PO별 리저브와 사용 내역에서 매번 센다(lib/reserveRules.ts).
 * 관리팀이 적고, 담당자·팀장·대표는 보기만 한다(12-24 사용자 결정). 「기존 수기 입력분」은 관리팀만.
 */
export default async function ReservePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireUser();
  const admin = isAdminTeam(me);
  if (!(await getSettings()).reserveOn) return <ReserveClosed admin={admin} />;
  const q = sp(await searchParams);
  return snapshot(() => listView(me, admin, q)); // 위 합계와 아래 표를 한 시점으로(삼-04)
}

async function listView(me: Member, admin: boolean, q: Record<string, string>) {
  const tab: Tab = q.tab === "each" || q.tab === "project" || (q.tab === "manual" && admin) ? (q.tab as Tab) : "client";
  const client = idOf(q.client);
  const [t, gone] = await Promise.all([ledgerTotals(), admin ? orphanCounts() : Promise.resolve(null)]);
  const goneN = gone ? gone.bills + gone.fromGone + gone.usesGone : 0;
  const tabLink = (k: Tab, label: string) => (
    <Link href={"/reserve" + qs({ tab: k === "client" ? undefined : k })} aria-current={tab === k ? "page" : undefined}>{label}<LinkWait /></Link>
  );
  return (
    <>
      <div className="head">
        <h1>리저브</h1>
        {admin && <div className="row-actions"><Link className="btn primary" href="/reserve/new">계산서 등록</Link></div>}
      </div>
      <SegTabs>
        {tabLink("client", "클라이언트별")}
        {tabLink("each", "PO별")}
        {tabLink("project", "프로젝트별")}
        {admin && tabLink("manual", "기존 수기 입력분")}
      </SegTabs>
      <Flash q={q} />
      <div className="stats">
        <span className="stat"><span>잔액</span><b className="key">{won(t.left)}원</b> ({t.leftCount}건)</span>
        <span className="stat"><span>사용 예정</span><b>{won(t.planned)}원</b> ({t.plannedCount}건)</span>
      </div>
      {goneN > 0 && gone && (
        <p className="error">
          예전 인트라넷에서 삭제된 클라이언트·프로젝트를 가리키는 기록이 있습니다: 계산서 {gone.bills}장 · 발생 프로젝트 {gone.fromGone}건 · 사용 {gone.usesGone}건. 「PO별」에서 빨간 글자를 찾아 수정해 주세요.
        </p>
      )}
      {tab === "client" && (await ClientTab())}
      {tab === "each" && (await EachTab({ client, me }))}
      {tab === "project" && (await ProjectTab({ me }))}
      {tab === "manual" && (await ManualTab())}
    </>
  );
}

async function ClientTab() {
  const list = await clientSums();
  return (
    <div className="tbl-wrap m-cards">
      <table>
        <thead><tr><th className="l">클라이언트</th><th className="c">건수</th><th className="n">배정액</th><th className="n">사용액(예정 포함)</th><th className="n">사용 예정</th><th className="n">잔액</th></tr></thead>
        <tbody>
          {list.map((c) => (
            <tr key={c.client_num}>
              <td className="l m-title"><Link href={"/reserve" + qs({ tab: "each", client: c.client_num })}>{c.client_name ?? <span className="error">삭제된 클라이언트(#{c.client_num})</span>}</Link></td>
              <td className="c m-no" data-l="건수">{c.n}</td>
              <td className="n m-fig3" data-l="배정액">{won(c.amount)}</td><td className="n m-fig3" data-l="사용액(예정 포함)">{won(c.used)}</td><td className="n m-fig3" data-l="사용 예정">{won(c.planned)}</td><td className="n m-money" data-l="잔액"><b className="amt">{won(c.left)}</b></td>
            </tr>
          ))}
          {!list.length && <tr><td colSpan={6} className="c muted m-full">등록된 리저브가 없습니다.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

async function EachTab({ client, me }: { client: number; me: Awaited<ReturnType<typeof requireUser>> }) {
  const list = await listReserves(client ? { client } : {});
  return (
    <>
      {client > 0 && (
        <p className="muted">
          {list[0]?.client_name ?? "선택한 클라이언트"}만 표시 중 · <Link href="/reserve?tab=each">전체 보기</Link>
        </p>
      )}
      <div className="tbl-wrap m-cards">
        <table>
          <thead><tr><th>발행일</th><th className="l">클라이언트</th><th className="l">PO</th><th className="l">발생 프로젝트</th><th className="n">배정액</th><th className="n">사용액(예정 포함)</th><th className="n">사용 예정</th><th className="n">잔액</th><th>상태</th></tr></thead>
          <tbody>
            {list.map((r) => (
              <tr key={r.id}>
                <td data-l="발행일"><Link href={`/reserve/bill/${r.bill_id}`}>{showDate(r.issue_date)}</Link></td>
                <td className="l" data-l="클라이언트">{r.client_name ?? <span className="error">삭제된 클라이언트(#{r.client_num})</span>}</td>
                <td className="l m-title"><Link href={`/reserve/${r.id}`}>{r.po_no || "(PO 없음)"}</Link></td>
                <td className="l m-full" data-l="발생 프로젝트"><ProjName p={r.from} me={me} /></td>
                <td className="n m-fig3" data-l="배정액">{won(r.amount)}</td><td className="n m-fig3" data-l="사용액(예정 포함)">{won(r.used)}</td><td className="n m-fig3" data-l="사용 예정">{won(r.planned)}</td><td className="n m-money" data-l="잔액"><b className="amt">{won(r.left)}</b></td>
                <td className="m-no"><ReserveState left={r.left} uses={r.use_n} /></td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan={9} className="c muted m-full">등록된 리저브가 없습니다.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}

async function ProjectTab({ me }: { me: Awaited<ReturnType<typeof requireUser>> }) {
  // 볼 수 없는 프로젝트(다른 팀)는 프로젝트별 금액도 보이지 않게 한 줄로 합친다(프로젝트 목록과 같은 규칙 roles.canSeeProject)
  const all = await projectSums();
  const list = all.filter((p) => p.gone || canSeeProject(me, p));
  const hidden = all.filter((p) => !p.gone && !canSeeProject(me, p));
  const sum = (k: "from_amount" | "from_n" | "used_planned" | "used_done") => hidden.reduce((s, p) => s + p[k], 0);
  return (
    <div className="tbl-wrap m-cards">
      <table>
        <thead><tr><th className="l">프로젝트</th><th className="n">리저브 전환액</th><th className="n">사용 예정액</th><th className="n">사용 확정액</th></tr></thead>
        <tbody>
          {list.map((p) => (
            <tr key={p.pro_num ?? 0}>
              <td className="l m-title"><ProjName p={p} me={me} /></td>
              <td className="n m-fig3" data-l="리저브 전환액">{p.from_amount ? `${won(p.from_amount)} (${p.from_n}건)` : "-"}</td>
              <td className="n m-fig3" data-l="사용 예정액">{p.used_planned ? won(p.used_planned) : "-"}</td>
              <td className="n m-fig3" data-l="사용 확정액">{p.used_done ? won(p.used_done) : "-"}</td>
            </tr>
          ))}
          {hidden.length > 0 && (
            <tr>
              <td className="l muted m-title">다른 팀 프로젝트 {hidden.length}건</td>
              <td className="n m-fig3" data-l="리저브 전환액">{sum("from_amount") ? `${won(sum("from_amount"))} (${sum("from_n")}건)` : "-"}</td>
              <td className="n m-fig3" data-l="사용 예정액">{sum("used_planned") ? won(sum("used_planned")) : "-"}</td>
              <td className="n m-fig3" data-l="사용 확정액">{sum("used_done") ? won(sum("used_done")) : "-"}</td>
            </tr>
          )}
          {!all.length && <tr><td colSpan={4} className="c muted m-full">리저브와 연결된 프로젝트가 없습니다.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

/** 기존 수기 입력분(2026 이후 프로젝트). 전환 뒤에는 남은 항목이 곧 이관하지 않은 항목이다. 취소 계산서가 있거나 읽을 수 없으면 「계산서 수정」부터 하게 한다 */
async function ManualTab() {
  const [list, after] = await Promise.all([manualReserveLines(), cutoverDone()]);
  return (
    <>
      <p className="muted">행사명에 Reserve·리저브가 포함된 2026년 이후 프로젝트입니다. {after ? "「이관」으로 등록한 계산서 항목은 프로젝트에서 제외됩니다. 취소 계산서(0원 이하)가 있으면 「계산서 수정」에서 금액을 먼저 정리합니다." : "계산서를 등록할 때 「이관 원본 프로젝트」로 선택하면 이관 완료로 봅니다."}{after && list.some((p) => p.fix && p.moved_n > 0) && " 이미 이관한 계산서가 취소되었으면 리저브의 배정액과 계산서 금액을 줄인 뒤 프로젝트의 취소 항목을 삭제합니다."}</p>
      <div className="tbl-wrap m-cards">
        <table>
          <thead><tr><th className="l">프로젝트</th><th className="l">클라이언트</th><th className="l">계산서 내역</th><th className="n">계산서 합계</th><th className="n">이관액</th><th>이관 여부</th><th><span className="sr">처리</span></th></tr></thead>
          <tbody>
            {list.map((p) => {
              const sum = p.items.reduce((s, i) => s + i.amount, 0);
              const noted = p.moved;
              const state = moveStateOf({ noted, count: p.moved_n, sum, after, left: p.left, fix: p.fix });
              return (
                <tr key={p.pro_num ?? 0}>
                  <td className="l m-title"><Link href={`/projects/${p.pro_num}/lines`}><EventName name={p.project_name} /></Link></td>
                  <td className="l" data-l="클라이언트">{p.client ?? ""}</td>
                  <td className="wrap m-full" data-l="계산서 내역">{p.items.length ? p.items.map((i, k) => <div key={k}>{showDate(i.date) || "날짜 없음"} · {i.money}{[i.issuer, i.memo].filter(Boolean).map((t, n) => <span key={n} className="muted"> · {t}</span>)}</div>) : <span className="muted">없음</span>}</td>
                  <td className="n m-money" data-l="계산서 합계"><span className="amt">{won(sum)}</span></td>
                  <td className="n" data-l="이관액">{noted ? won(noted) : "-"}</td>
                  <td className="m-no">{state === "이관 완료" || state === "이관할 항목 없음" ? state : <span className="error">{state}</span>}</td>
                  <td className="m-acts">{(after ? p.groups.length > 0 : p.moved_n === 0) && <Link className="btn mini" href={moveUrl(p.pro_num, after ? p.groups[0].mark : undefined)}>이관</Link>}{state === "계산서 수정 필요" && <Link className="btn mini" href={`/projects/${p.pro_num}/edit`}>계산서 수정</Link>}</td>
                </tr>
              );
            })}
            {!list.length && <tr><td colSpan={7} className="c muted m-full">기존 수기 입력분이 없습니다.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
