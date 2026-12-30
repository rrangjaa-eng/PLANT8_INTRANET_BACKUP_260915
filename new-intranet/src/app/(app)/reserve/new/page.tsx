import { requireAdminTeam } from "@/lib/session";
import { FieldName } from "@/components/FieldName";
import { cutoverDone } from "@/lib/cutover";
import { getSettings } from "@/lib/settings";
import { idOf, sp } from "@/lib/form";
import { kstTodayIso } from "@/lib/dates";
import { shownName } from "@/lib/projectCode";
import { moveDay } from "@/lib/reserveRules";
import { clientChoices, manualReserveLines, projectChoices, sameBillList } from "@/lib/repo/reserve";
import { Flash } from "@/components/Flash";
import { Once } from "@/components/Once";
import { ActionForm } from "@/components/ActionForm";
import { MoneyInput } from "@/components/AmountInput";
import { DateInput } from "@/components/DateInput";
import { SameBillAsk } from "@/components/SameBills";
import { ProjectPick } from "@/components/ProjectPick";
import { saveBill } from "../actions";
import { ReserveClosed } from "../parts";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "리저브 계산서 등록" };

/**
 * 계산서 1장 + 첫 PO별 리저브(PO 하나). PO별 리저브를 더 나누려면 등록 뒤 계산서 화면에서 「PO별 리저브 추가」.
 * 섞인 계산서는 아직 쓸 프로젝트를 모르는 몫만 PO별 리저브로 적는다(정해진 프로젝트 몫은 지금처럼 그 프로젝트 계산서 칸에).
 */
export default async function NewReserveBill({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdminTeam();
  if (!(await getSettings()).reserveOn) return <ReserveClosed admin />;
  const q = sp(await searchParams);
  const [clients, projects, manual, same, after] = await Promise.all([clientChoices(), projectChoices(), manualReserveLines(), sameBillList(), cutoverDone()]);
  const moved = idOf(q.moved);
  const from = manual.find((m) => m.pro_num === moved);
  // 전환 뒤에는 계산서 한 장(발행일 하나)씩 이관한다: 「이관」이 정해 준 항목(line)과 그 발행일의 합을 채운다. 주소에 적혀 있어 저장이 거절되거나 그사이 다른 사람이 이관해도 다른 항목으로 바뀌지 않는다
  const day = !from || !after ? undefined : q.line === undefined ? from.rest[0]?.day : moveDay(q.line);
  const items = !from ? [] : after ? from.items.filter((i) => i.day === day) : from.items;
  const fromSum = items.reduce((s, i) => s + i.amount, 0);
  return (
    <>
      <div className="head"><h1>리저브 계산서 등록</h1></div>
      <Flash q={q} />
      <ActionForm data-keep={`bill-new:${moved || ""}`} action={saveBill} className="panel form-grid">
        <Once />
        {from && day !== undefined && <input type="hidden" name="moved_day" value={`${from.pro_num}:${day}`} />}
        <input type="hidden" name="back" value="/reserve/new" />
        <fieldset className="fields">
          <legend>계산서</legend>
          <label className="span2"><FieldName req>클라이언트</FieldName>
            <select name="client_num" required defaultValue="">
              <option value="" disabled>클라이언트 선택</option>
              {clients.map((c) => <option key={c.num} value={c.num}>{c.name}</option>)}
            </select>
          </label>
          <label><FieldName req>발행일</FieldName><DateInput name="issue_date" required defaultValue={items[0]?.date || kstTodayIso()} /></label>
          <label><FieldName req>계산서 금액</FieldName><MoneyInput name="total" required defaultValue={fromSum || ""} /></label>
          <label className="span2">이관 원본 프로젝트
            <select name="moved_from" defaultValue={from ? String(from.pro_num) : ""}>
              <option value="">없음(새로 받은 리저브)</option>
              {manual.map((m) => <option key={m.pro_num} value={m.pro_num ?? ""}>{shownName(m.project_name)}</option>)}
            </select>
          </label>
          <label className="span2">메모<input name="bill_memo" maxLength={300} placeholder="섞인 계산서면 전체 금액·정해진 프로젝트 몫" /></label>
        </fieldset>
        <fieldset className="fields">
          <legend>첫 PO별 리저브</legend>
          <label>PO 번호<input name="po_no" maxLength={60} /></label>
          <label><FieldName req>배정액</FieldName><MoneyInput name="amount" required defaultValue={fromSum || ""} /></label>
          <label className="span2">발생 프로젝트(잔액 전환분이면)
            <ProjectPick name="from_pro_num" options={projects} defaultValue="" empty="없음(선결제분)" />
          </label>
          <label className="span2">메모<input name="memo" maxLength={300} /></label>
        </fieldset>
        <SameBillAsk list={same} />
        <div className="actions">
          <button className="btn primary" type="submit">등록</button>
          <a className="btn" href="/reserve">취소</a>
        </div>
      </ActionForm>
    </>
  );
}
