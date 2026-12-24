import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/session";
import { isAdminTeam } from "@/lib/roles";
import { getSettings } from "@/lib/settings";
import { idOf, sp } from "@/lib/form";
import { won } from "@/lib/money";
import { showDate } from "@/lib/dates";
import { shownName } from "@/lib/projectCode";
import { statusOf } from "@/lib/reserveRules";
import { billVer, clientChoices, getBill, listReserves, manualReserveLines, projectChoices } from "@/lib/repo/reserve";
import { Flash } from "@/components/Flash";
import { Once } from "@/components/Once";
import { ActionForm } from "@/components/ActionForm";
import { MoneyInput } from "@/components/AmountInput";
import { DateInput } from "@/components/DateInput";
import { ProjectPick } from "@/components/ProjectPick";
import { DelButton } from "@/components/DelButton";
import { editBill, removeBill, saveReserve } from "../../actions";
import { ProjName, ReserveClosed } from "../../parts";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "리저브 계산서" };

/** 계산서 1장과 그 봉투들. 관리팀은 계산서를 고치고 봉투를 더한다 */
export default async function ReserveBillPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireUser();
  const admin = isAdminTeam(me);
  if (!(await getSettings()).reserveOn) return <ReserveClosed admin={admin} />;
  const id = idOf((await params).id);
  const q = sp(await searchParams);
  const b = id ? await getBill(id) : undefined;
  if (!b) notFound();
  const list = await listReserves({ bill: id });
  const [clients, projects, manual] = admin ? await Promise.all([clientChoices(), projectChoices(), manualReserveLines()]) : [[], [], []];
  const back = `/reserve/bill/${id}`;
  const rest = b.total - b.reserved;
  return (
    <>
      <div className="head">
        <h1>리저브 계산서 · {b.client_name ?? `없어진 클라이언트(#${b.client_num})`} · {showDate(b.issue_date)}</h1>
        <div className="row-actions"><Link className="btn" href="/reserve?tab=each">현황으로</Link></div>
      </div>
      <Flash q={q} />
      <div className="stats">
        <span className="stat"><span>계산서 금액</span><b>{won(b.total)}원</b></span>
        <span className="stat"><span>봉투로 나눈 돈</span><b>{won(b.reserved)}원</b></span>
        <span className="stat"><span>봉투 밖(정해진 행사 몫)</span><b>{won(rest)}원</b></span>
        {b.moved.pro_num !== null && <span className="stat"><span>옮겨 적은 예전 리저브 행사</span><b><ProjName p={b.moved} me={me} /></b></span>}
      </div>
      {b.memo && <p className="muted">메모: {b.memo}</p>}

      <div className="tbl-wrap">
        <table>
          <thead><tr><th>PO</th><th>나온 행사</th><th className="n">봉투 금액</th><th className="n">쓴 돈(예정 포함)</th><th className="n">사용 예정</th><th className="n">남은 돈</th><th>상태</th></tr></thead>
          <tbody>
            {list.map((r) => (
              <tr key={r.id}>
                <td><Link href={`/reserve/${r.id}`}>{r.po_no || "(PO 없음)"}</Link></td>
                <td><ProjName p={r.from} me={me} /></td>
                <td className="n">{won(r.amount)}</td><td className="n">{won(r.used)}</td><td className="n">{won(r.planned)}</td><td className="n"><b>{won(r.left)}</b></td>
                <td>{statusOf(r.left, r.use_n)}</td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan={7} className="c muted">봉투가 없습니다.</td></tr>}
          </tbody>
        </table>
      </div>

      {admin && (
        <>
          {rest > 0 && (
            <div className="panel">
              <h2>봉투 더하기</h2>
              <ActionForm action={saveReserve} className="form-grid">
                <Once />
                <input type="hidden" name="bill_id" value={id} />
                <input type="hidden" name="back" value={back} />
                <fieldset className="fields">
                  <label>PO 번호<input name="po_no" maxLength={60} /></label>
                  <label>봉투 금액<MoneyInput name="amount" required defaultValue={rest} /></label>
                  <label className="span2">나온 행사(쓰고 남은 돈이면)
                    <ProjectPick name="from_pro_num" options={projects} defaultValue="" empty="없음(처음부터 미리 낸 돈)" />
                  </label>
                  <label className="span2">메모<input name="memo" maxLength={300} /></label>
                </fieldset>
                <div className="actions"><button className="btn primary" type="submit">봉투 더하기</button></div>
              </ActionForm>
            </div>
          )}
          <div className="panel">
            <h2>계산서 고치기</h2>
            <ActionForm action={editBill} className="form-grid">
              <input type="hidden" name="id" value={id} />
              <input type="hidden" name="_ver" value={billVer(b)} />
              <input type="hidden" name="back" value={back} />
              <fieldset className="fields">
                <label className="span2">클라이언트
                  <select name="client_num" required defaultValue={String(b.client_num)}>
                    {!clients.some((c) => c.num === b.client_num) && <option value={b.client_num}>{b.client_name ?? `#${b.client_num}`}</option>}
                    {clients.map((c) => <option key={c.num} value={c.num}>{c.name}</option>)}
                  </select>
                </label>
                <label>발행일<DateInput name="issue_date" required defaultValue={b.issue_date} /></label>
                <label>계산서 금액<MoneyInput name="total" required defaultValue={b.total} /></label>
                <label className="span2">옮겨 적은 예전 리저브 행사
                  <select name="moved_from" defaultValue={b.moved.pro_num === null ? "" : String(b.moved.pro_num)}>
                    <option value="">없음(새로 받은 리저브)</option>
                    {b.moved.pro_num !== null && !manual.some((m) => m.pro_num === b.moved.pro_num) && <option value={b.moved.pro_num}>{shownName(b.moved.project_name) || `#${b.moved.pro_num}`}</option>}
                    {manual.map((m) => <option key={m.pro_num} value={m.pro_num ?? ""}>{shownName(m.project_name)}</option>)}
                  </select>
                </label>
                <label className="span2">메모<input name="bill_memo" maxLength={300} defaultValue={b.memo} /></label>
              </fieldset>
              <div className="actions">
                <button className="btn primary" type="submit">저장</button>
              </div>
            </ActionForm>
            <ActionForm action={removeBill} className="actions">
              <input type="hidden" name="id" value={id} />
              <DelButton label message={`이 계산서와 봉투 ${list.length}건을 삭제하시겠습니까?\n쓴 기록이 있으면 지워지지 않습니다.`} what="리저브 계산서" />
            </ActionForm>
          </div>
        </>
      )}
    </>
  );
}
