import Link from "next/link";
import { ReserveState } from "@/components/ReserveState";
import { FieldName } from "@/components/FieldName";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { snapshot } from "@/lib/db";
import { cutoverDone } from "@/lib/cutover";
import { isAdminTeam, type Member } from "@/lib/roles";
import { getSettings } from "@/lib/settings";
import { idOf, sp, withMsg } from "@/lib/form";
import { won } from "@/lib/money";
import { showDate } from "@/lib/dates";
import { shownName } from "@/lib/projectCode";
import { BILL_GONE, clientFirst } from "@/lib/reserveRules";
import { billDeleteVer, billTargetVer, billVer, clientChoices, getBill, linkedPros, listReserves, manualReserveLines, projectChoices, sameBillList, settledUses } from "@/lib/repo/reserve";
import { Flash } from "@/components/Flash";
import { Once } from "@/components/Once";
import { ActionForm } from "@/components/ActionForm";
import { MoneyInput } from "@/components/AmountInput";
import { StartMoney } from "@/components/StartMoney";
import { DateInput } from "@/components/DateInput";
import { SameBillAsk } from "@/components/SameBills";
import { ProjectPick } from "@/components/ProjectPick";
import { OriginSubmit } from "@/components/ReserveSubmit";
import { DelButton } from "@/components/DelButton";
import { editBill, removeBill, saveReserve } from "../../actions";
import { ProjName, ReserveClosed } from "../../parts";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "리저브 계산서" };

/** 계산서 1장과 그 PO별 리저브들. 관리팀은 계산서를 고치고 PO별 리저브를 더한다 */
export default async function ReserveBillPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireUser();
  const admin = isAdminTeam(me);
  if (!(await getSettings()).reserveOn) return <ReserveClosed admin={admin} />;
  const id = idOf((await params).id);
  const q = sp(await searchParams);
  return snapshot(() => billView(me, id, q)); // 읽는 것 전부를 한 시점으로(재-26)
}

async function billView(me: Member, id: number, q: Record<string, string>) {
  const admin = isAdminTeam(me);
  const b = id ? await getBill(id) : undefined;
  if (!b) redirect(withMsg("/reserve?tab=each", BILL_GONE, "error")); // PO별 리저브 화면과 같다
  const list = await listReserves({ bill: id });
  const [clients, projects, manual, same, settled, linked] = admin ? await Promise.all([clientChoices(), projectChoices(), manualReserveLines(), sameBillList(), settledUses(id), linkedPros(id)]) : [[], [], [], [], [], []];
  // 전환 뒤에는 계산서 항목이 남은 프로젝트를 이관 원본으로 고를 수 없다(「이관」으로만 옮긴다)
  const done = admin && (await cutoverDone());
  const origins = done ? manual.filter((m) => !m.left) : manual;
  // 전환 뒤에는 이관·전환한 금액이 프로젝트 계산서 항목에서 빠져 있다. 리저브만 지우면 그 금액이 어디에도 남지 않는다
  const lost = admin && (b.moved.pro_num !== null || list.some((r) => r.from_pro_num !== null)) && done;
  const parties = Object.fromEntries(projects.map((p) => [p.value, p.client]));
  const back = `/reserve/bill/${id}`;
  const rest = b.total - b.reserved;
  return (
    <>
      <div className="head">
        <h1>리저브 계산서 · {b.client_name ?? `삭제된 클라이언트(#${b.client_num})`} · {showDate(b.issue_date)}</h1>
        <div className="row-actions"><Link className="btn" href="/reserve?tab=each">현황으로</Link></div>
      </div>
      <Flash q={q} />
      <div className="stats">
        <span className="stat"><span>계산서 금액</span><b>{won(b.total)}원</b></span>
        <span className="stat"><span>PO 배정액</span><b>{won(b.reserved)}원</b></span>
        <span className="stat"><span>미배정액(확정 프로젝트분)</span><b className="key">{won(rest)}원</b></span>
        {b.moved.pro_num !== null && <span className="stat"><span>이관 원본 프로젝트</span><b><ProjName p={b.moved} me={me} /></b></span>}
      </div>
      {b.memo && <p className="muted">메모: {b.memo}</p>}

      <div className="tbl-wrap m-cards">
        <table>
          <thead><tr><th className="l">PO</th><th className="l">발생 프로젝트</th><th className="n">배정액</th><th className="n">사용액(예정 포함)</th><th className="n">사용 예정</th><th className="n">잔액</th><th>상태</th></tr></thead>
          <tbody>
            {list.map((r) => (
              <tr key={r.id}>
                <td className="l m-title"><Link href={`/reserve/${r.id}`}>{r.po_no || "(PO 없음)"}</Link></td>
                <td className="l m-full" data-l="발생 프로젝트"><ProjName p={r.from} me={me} /></td>
                <td className="n m-fig3" data-l="배정액">{won(r.amount)}</td><td className="n m-fig3" data-l="사용액(예정 포함)">{won(r.used)}</td><td className="n m-fig3" data-l="사용 예정">{won(r.planned)}</td><td className="n m-money" data-l="잔액"><b className="amt">{won(r.left)}</b></td>
                <td className="m-no"><ReserveState left={r.left} uses={r.use_n} /></td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan={7} className="c muted m-full">PO별 리저브가 없습니다.</td></tr>}
          </tbody>
        </table>
      </div>

      {admin && (
        <>
          {rest > 0 && (
            <div className="panel">
              <h2>PO별 리저브 등록</h2>
              <ActionForm data-item={`bill:${b.id}`} ver={billTargetVer(b)} action={saveReserve} className="form-grid">
                <Once />
                <input type="hidden" name="bill_id" value={id} />
                <input type="hidden" name="back" value={back} />
                <fieldset className="fields">
                  <label>PO 번호<input name="po_no" maxLength={60} /></label>
                  <StartMoney name="amount" label="배정액" start={rest} />
                  <label className="span2">발생 프로젝트(잔액 전환분이면)
                    <ProjectPick name="from_pro_num" options={clientFirst(projects, b.client_code)} defaultValue="" empty="없음(선결제분)" />
                  </label>
                  <label className="span2">메모<input name="memo" maxLength={300} /></label>
                </fieldset>
                <div className="actions"><OriginSubmit pros={["from_pro_num"]} client={{ code: b.client_code, name: b.client_name ?? "" }} parties={parties} ask="등록하시겠습니까?">PO별 리저브 등록</OriginSubmit></div>
              </ActionForm>
            </div>
          )}
          <div className="panel">
            <h2>계산서 수정</h2>
            <ActionForm data-item={`bill:${b.id}`} ver={billVer(b)} action={editBill} className="form-grid">
              <input type="hidden" name="id" value={id} />
              <input type="hidden" name="back" value={back} />
              <input type="hidden" name="year_ok" />
              <fieldset className="fields">
                <label className="span2"><FieldName req>클라이언트</FieldName>
                  <select name="client_num" required defaultValue={String(b.client_num)}>
                    {!clients.some((c) => c.num === b.client_num) && <option value={b.client_num}>{b.client_name ?? `#${b.client_num}`}</option>}
                    {clients.map((c) => <option key={c.num} value={c.num}>{c.name}</option>)}
                  </select>
                </label>
                <label><FieldName req>발행일</FieldName><DateInput name="issue_date" required defaultValue={b.issue_date} /></label>
                <label><FieldName req>계산서 금액</FieldName><MoneyInput name="total" required defaultValue={b.total} /></label>
                <label className="span2">이관 원본 프로젝트
                  <select name="moved_from" defaultValue={b.moved.pro_num === null ? "" : String(b.moved.pro_num)}>
                    <option value="">없음(새로 받은 리저브)</option>
                    {b.moved.pro_num !== null && !origins.some((m) => m.pro_num === b.moved.pro_num) && <option value={b.moved.pro_num}>{shownName(b.moved.project_name) || `#${b.moved.pro_num}`}</option>}
                    {origins.map((m) => <option key={m.pro_num} value={m.pro_num ?? ""}>{shownName(m.project_name)}</option>)}
                  </select>
                </label>
                <label className="span2">메모<input name="bill_memo" maxLength={300} defaultValue={b.memo} /></label>
              </fieldset>
              <SameBillAsk list={same} self={b.id} was={{ client_num: b.client_num, date: b.issue_date, pros: [b.moved.pro_num] }} />
              <div className="actions">
                <OriginSubmit pros={["moved_from"]} linked={linked} clients={Object.fromEntries(clients.map((c) => [c.num, c.client]))} parties={parties} year={{ from: b.issue_date, uses: settled }} ask="저장하시겠습니까?">저장</OriginSubmit>
              </div>
            </ActionForm>
            <ActionForm data-drops={`bill:${b.id}`} ver={billDeleteVer(b, list)} action={removeBill} className="actions">
              <input type="hidden" name="id" value={id} />
              <DelButton label message={`이 계산서와 PO별 리저브 ${list.length}건을 삭제하시겠습니까?${lost ? "\n프로젝트의 계산서 항목은 자동으로 되돌아오지 않습니다. 프로젝트 계산서 금액이면 삭제한 뒤 그 프로젝트에 다시 입력해 주세요." : ""}`} what="리저브 계산서" off={list.some((r) => r.use_n > 0)} />
            </ActionForm>
          </div>
        </>
      )}
    </>
  );
}
