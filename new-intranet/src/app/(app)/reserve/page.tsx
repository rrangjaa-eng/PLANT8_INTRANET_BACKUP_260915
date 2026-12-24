import Link from "next/link";
import { requireUser } from "@/lib/session";
import { canSeeProject, isAdminTeam } from "@/lib/roles";
import { getSettings } from "@/lib/settings";
import { qs, sp, idOf } from "@/lib/form";
import { won } from "@/lib/money";
import { showDate } from "@/lib/dates";
import { shownName } from "@/lib/projectCode";
import { statusOf } from "@/lib/reserveRules";
import { clientSums, ledgerTotals, listReserves, manualReserveLines, orphanCounts, projectSums } from "@/lib/repo/reserve";
import { Flash } from "@/components/Flash";
import { ProjName, ReserveClosed } from "./parts";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "리저브 현황" };

type Tab = "client" | "each" | "project" | "manual";

/**
 * 리저브 현황: 클라이언트별 · 한 건씩(봉투) · 행사별. 숫자는 모두 봉투와 쓴 기록에서 매번 센다(lib/reserveRules.ts).
 * 1단계는 관리팀이 적고, 담당자·팀장·대표는 보기만 한다(12-24 사용자 결정). 「손으로 적은 줄」은 관리팀만.
 */
export default async function ReservePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireUser();
  const admin = isAdminTeam(me);
  if (!(await getSettings()).reserveOn) return <ReserveClosed admin={admin} />;
  const q = sp(await searchParams);
  const tab: Tab = q.tab === "each" || q.tab === "project" || (q.tab === "manual" && admin) ? (q.tab as Tab) : "client";
  const client = idOf(q.client);
  const [t, gone] = await Promise.all([ledgerTotals(), admin ? orphanCounts() : Promise.resolve(null)]);
  const goneN = gone ? gone.bills + gone.fromGone + gone.usesGone : 0;
  const tabLink = (k: Tab, label: string) => (
    <Link href={"/reserve" + qs({ tab: k === "client" ? undefined : k })} aria-current={tab === k ? "page" : undefined}>{label}</Link>
  );
  return (
    <>
      <div className="head">
        <h1>리저브 현황</h1>
        {admin && <div className="row-actions"><Link className="btn primary" href="/reserve/new">계산서 등록</Link></div>}
      </div>
      <nav className="seg-tabs" aria-label="보기">
        {tabLink("client", "클라이언트별")}
        {tabLink("each", "한 건씩")}
        {tabLink("project", "행사별")}
        {admin && tabLink("manual", "손으로 적은 줄")}
      </nav>
      <Flash q={q} />
      <div className="stats">
        <span className="stat"><span>남은 돈</span><b>{won(t.left)}원</b> ({t.leftCount}건)</span>
        <span className="stat"><span>사용 예정</span><b>{won(t.planned)}원</b> ({t.plannedCount}건)</span>
      </div>
      {goneN > 0 && gone && (
        <p className="error">
          예전 인트라넷에서 지워진 클라이언트·프로젝트를 가리키는 기록이 있습니다: 계산서 {gone.bills}장 · 나온 행사 {gone.fromGone}건 · 사용 {gone.usesGone}건. 「한 건씩」에서 빨간 글자를 찾아 고쳐 주세요.
        </p>
      )}
      {tab === "client" && <ClientTab />}
      {tab === "each" && <EachTab client={client} me={me} />}
      {tab === "project" && <ProjectTab me={me} />}
      {tab === "manual" && <ManualTab />}
    </>
  );
}

async function ClientTab() {
  const list = await clientSums();
  return (
    <div className="tbl-wrap">
      <table>
        <thead><tr><th>클라이언트</th><th className="c">건수</th><th className="n">받은 돈</th><th className="n">쓴 돈(예정 포함)</th><th className="n">사용 예정</th><th className="n">남은 돈</th></tr></thead>
        <tbody>
          {list.map((c) => (
            <tr key={c.client_num}>
              <td><Link href={"/reserve" + qs({ tab: "each", client: c.client_num })}>{c.client_name ?? <span className="error">없어진 클라이언트(#{c.client_num})</span>}</Link></td>
              <td className="c">{c.n}</td>
              <td className="n">{won(c.amount)}</td><td className="n">{won(c.used)}</td><td className="n">{won(c.planned)}</td><td className="n"><b>{won(c.left)}</b></td>
            </tr>
          ))}
          {!list.length && <tr><td colSpan={6} className="c muted">적힌 리저브가 없습니다.</td></tr>}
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
          {list[0]?.client_name ?? "고른 클라이언트"}만 보는 중 · <Link href="/reserve?tab=each">전체 보기</Link>
        </p>
      )}
      <div className="tbl-wrap">
        <table>
          <thead><tr><th>발행일</th><th>클라이언트</th><th>PO</th><th>나온 행사</th><th className="n">봉투 금액</th><th className="n">쓴 돈(예정 포함)</th><th className="n">사용 예정</th><th className="n">남은 돈</th><th>상태</th></tr></thead>
          <tbody>
            {list.map((r) => (
              <tr key={r.id}>
                <td><Link href={`/reserve/bill/${r.bill_id}`}>{showDate(r.issue_date)}</Link></td>
                <td>{r.client_name ?? <span className="error">없어진 클라이언트(#{r.client_num})</span>}</td>
                <td><Link href={`/reserve/${r.id}`}>{r.po_no || "(PO 없음)"}</Link></td>
                <td><ProjName p={r.from} me={me} /></td>
                <td className="n">{won(r.amount)}</td><td className="n">{won(r.used)}</td><td className="n">{won(r.planned)}</td><td className="n"><b>{won(r.left)}</b></td>
                <td>{statusOf(r.left, r.use_n)}</td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan={9} className="c muted">적힌 리저브가 없습니다.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}

async function ProjectTab({ me }: { me: Awaited<ReturnType<typeof requireUser>> }) {
  // 볼 수 없는 행사(다른 팀)는 행사별 금액도 보이지 않게 한 줄로 합친다(프로젝트 목록과 같은 규칙 roles.canSeeProject)
  const all = await projectSums();
  const list = all.filter((p) => p.gone || canSeeProject(me, p));
  const hidden = all.filter((p) => !p.gone && !canSeeProject(me, p));
  const sum = (k: "from_amount" | "from_n" | "used_planned" | "used_done") => hidden.reduce((s, p) => s + p[k], 0);
  return (
    <div className="tbl-wrap">
      <table>
        <thead><tr><th>행사</th><th className="n">남아 리저브로 간 돈</th><th className="n">리저브에서 쓸 돈(예정)</th><th className="n">리저브에서 쓴 돈(확정)</th></tr></thead>
        <tbody>
          {list.map((p) => (
            <tr key={p.pro_num ?? 0}>
              <td><ProjName p={p} me={me} /></td>
              <td className="n">{p.from_amount ? `${won(p.from_amount)} (${p.from_n}건)` : "-"}</td>
              <td className="n">{p.used_planned ? won(p.used_planned) : "-"}</td>
              <td className="n">{p.used_done ? won(p.used_done) : "-"}</td>
            </tr>
          ))}
          {hidden.length > 0 && (
            <tr>
              <td className="muted">다른 팀 행사 {hidden.length}건</td>
              <td className="n">{sum("from_amount") ? `${won(sum("from_amount"))} (${sum("from_n")}건)` : "-"}</td>
              <td className="n">{sum("used_planned") ? won(sum("used_planned")) : "-"}</td>
              <td className="n">{sum("used_done") ? won(sum("used_done")) : "-"}</td>
            </tr>
          )}
          {!all.length && <tr><td colSpan={4} className="c muted">리저브와 이어진 행사가 없습니다.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

/** 손으로 적은 예전 리저브 줄(2026 이후 프로젝트): 장부에 옮겨 적었는지 금액으로 견준다. 프로젝트 계산서 칸은 전환 때 정리(12-24 결정) */
async function ManualTab() {
  const list = await manualReserveLines();
  return (
    <>
      <p className="muted">행사명에 Reserve·리저브가 든 2026년 이후 프로젝트입니다. 계산서를 등록할 때 「옮겨 적은 예전 리저브 행사」로 고르면 옮김으로 셉니다. 프로젝트의 계산서 칸은 전환 때 정리합니다.</p>
      <div className="tbl-wrap">
        <table>
          <thead><tr><th>행사</th><th>클라이언트</th><th>계산서 줄</th><th className="n">계산서 합계</th><th className="n">장부에 옮긴 돈</th><th>옮김</th><th></th></tr></thead>
          <tbody>
            {list.map((p) => {
              const sum = p.items.reduce((s, i) => s + i.amount, 0);
              const noted = p.moved;
              return (
                <tr key={p.pro_num ?? 0}>
                  <td><Link href={`/projects/${p.pro_num}/lines`}>{shownName(p.project_name)}</Link></td>
                  <td>{p.client ?? ""}</td>
                  <td className="wrap">{p.items.length ? p.items.map((i, k) => <div key={k}>{showDate(i.date) || "날짜 없음"} · {i.money}</div>) : <span className="muted">없음</span>}</td>
                  <td className="n">{won(sum)}</td>
                  <td className="n">{noted ? won(noted) : "-"}</td>
                  <td>{p.moved_n === 0 ? <span className="error">아직</span> : noted === sum ? "옮김" : <span className="error">금액 다름</span>}</td>
                  <td>{p.moved_n === 0 && <Link className="btn mini" href={"/reserve/new" + qs({ moved: p.pro_num })}>옮겨 적기</Link>}</td>
                </tr>
              );
            })}
            {!list.length && <tr><td colSpan={7} className="c muted">손으로 적은 리저브 줄이 없습니다.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
