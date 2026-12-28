import Link from "next/link";
import { requireAdminTeam } from "@/lib/session";
import { afterCutoverDiff, AFTER_PART_LABEL, type AfterPart, type RowDiff, type TableDiff } from "@/lib/afterCutover";
import { getCutover, getSyncState, oldInputWatch, syncHealth } from "@/lib/cutover";
import { showStamp } from "@/lib/dates";
import { dumpWhen } from "@/lib/syncDump";
import { legacyColLabel } from "@/lib/legacyTables";

/** 브라우저 탭 이름 */
export const metadata = { title: "전환 뒤 바뀐 것" };
export const dynamic = "force-dynamic";

/** 표마다 화면에 보일 줄 수(나머지는 엑셀로) */
const ROWS = 50;

/** 추가·삭제 줄은 값이 있는 칸을 앞에서 몇 개만 한 줄로. 칸 이름은 엑셀과 같은 한글 이름(legacyColLabel) */
const brief = (table: string, r: Record<string, string | null> | null) =>
  Object.entries(r ?? {})
    .filter(([, v]) => v !== null && v !== "")
    .slice(0, 6)
    .map(([k, v]) => `${legacyColLabel(table, k)}=${String(v).slice(0, 40)}`)
    .join(" · ");
function Change({ table, r }: { table: string; r: RowDiff }) {
  if (r.kind !== "수정") return <>{brief(table, r.after ?? r.before)}</>;
  return (
    <>
      {r.cols.map((c) => (
        <div key={c}>
          <b>{legacyColLabel(table, c)}</b>: {r.before?.[c] ?? "(빈칸)"} → {r.after?.[c] ?? "(빈칸)"}
        </div>
      ))}
    </>
  );
}

/** unsure: 비교를 마치지 못한 까닭(예전 인트라넷 쪽만). 있으면 「없습니다」라고 하지 않는다 */
async function Part({ part, id, unsure }: { part: AfterPart; id: string; unsure?: string }) {
  const r = await afterCutoverDiff(part, ROWS);
  const diff: TableDiff[] = "diff" in r ? r.diff : [];
  return (
    <section className="panel" id={id}>
      <div className="head">
        <h2>{AFTER_PART_LABEL[part]}</h2>
        {diff.length > 0 && <a className="btn" href={`/settings/sync/after-cutover/csv?part=${part}`}>엑셀로 받기</a>}
      </div>
      {unsure && <p><span className="chip warn">{unsure}</span> 아래 내용은 마지막으로 비교를 마친 자료의 것이라, 그 뒤 예전 인트라넷에 들어온 입력은 빠져 있습니다. 「자료 가져오기·전환」 화면에서 비교를 마친 때를 확인하세요.</p>}
      {"why" in r ? (
        <p className="muted">{r.why}</p>
      ) : diff.length === 0 ? (
        !unsure && <p className="muted">없습니다.</p>
      ) : (
        <>
          <div className="tbl-wrap"><table>
            <thead><tr><th>자료</th><th className="w80">추가</th><th className="w80">수정</th><th className="w80">삭제</th></tr></thead>
            <tbody>
              {diff.map((d) => (
                <tr key={d.table}>
                  <td className="wrap">{d.label}{d.note && <small className="muted"> ({d.note})</small>}</td>
                  <td>{d.added.toLocaleString("ko-KR")}</td>
                  <td>{d.changed.toLocaleString("ko-KR")}</td>
                  <td>{d.deleted.toLocaleString("ko-KR")}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
          {diff.filter((d) => d.rows.length).map((d) => (
            <div key={d.table} className="mt8">
              <h3>{d.label}</h3>
              <div className="tbl-wrap"><table>
                <thead><tr><th className="w80">구분</th><th className="w110">번호</th><th>내용</th></tr></thead>
                <tbody>
                  {d.rows.map((x, i) => (
                    <tr key={`${x.kind}-${x.key}-${i}`}>
                      <td><span className={`chip ${x.kind === "삭제" ? "bad" : x.kind === "추가" ? "yes" : "warn"}`}>{x.kind}</span></td>
                      <td>{x.key}</td>
                      <td className="wrap prewrap"><Change table={d.table} r={x} /></td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
              {d.added + d.changed + d.deleted > d.rows.length && <small className="muted">구분마다 앞 {ROWS}건만 보입니다. 전부는 엑셀로.</small>}
            </div>
          ))}
        </>
      )}
    </section>
  );
}

export default async function AfterCutoverPage() {
  await requireAdminTeam();
  const [cut, state, health] = await Promise.all([getCutover(), getSyncState(), syncHealth()]);
  const compare = cut?.status === "done" && !cut.closed_at ? oldInputWatch(state, health).compare : "done";
  return (
    <>
      <div className="head">
        <h1>전환 뒤 바뀐 것</h1>
        <Link className="btn" href="/settings/sync">자료 가져오기·전환으로</Link>
      </div>
      {cut?.snapshot_at && (
        <p className="muted">
          전환 직후({showStamp(cut.snapshot_at)}) 모습과 지금을 견줍니다. 예전 인트라넷으로 되돌아가야 하면 첫째 표를 엑셀로 받아 예전 인트라넷에 다시 입력합니다.
          {state?.old_watched_ref && <> 예전 인트라넷 쪽은 {dumpWhen(state.old_watched_ref)} 자료까지 봤습니다.</>}
        </p>
      )}
      <Part part="live" id="live" />
      <Part part="old" id="old" unsure={compare === "failed" ? "비교 실패" : compare === "pending" ? "확인 중" : undefined} />
    </>
  );
}
