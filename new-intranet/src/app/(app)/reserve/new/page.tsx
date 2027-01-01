import Link from "next/link";
import { requireAdminTeam } from "@/lib/session";
import { FieldName } from "@/components/FieldName";
import { cutoverDone } from "@/lib/cutover";
import { getSettings } from "@/lib/settings";
import { idOf, sp } from "@/lib/form";
import { kstTodayIso, showDate } from "@/lib/dates";
import { leadingAmount, won } from "@/lib/money";
import { shownName } from "@/lib/projectCode";
import { MOVE_FIX, moveUrl, sameClient } from "@/lib/reserveRules";
import { clientChoices, manualReserveLines, projectChoices, sameBillList } from "@/lib/repo/reserve";
import { Flash } from "@/components/Flash";
import { Once } from "@/components/Once";
import { ActionForm } from "@/components/ActionForm";
import { MoneyInput } from "@/components/AmountInput";
import { FollowMoney } from "@/components/FollowMoney";
import { DateInput } from "@/components/DateInput";
import { SameBillAsk } from "@/components/SameBills";
import { ClientFirstPick } from "@/components/ClientFirstPick";
import { OriginSubmit } from "@/components/ReserveSubmit";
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
  // 전환 뒤의 「이관」은 계산서 한 장(발행일 하나)씩이고, 저장하면 그 항목이 프로젝트에서 빠진다. 주소의 지문(line)이 항목을 가리켜, 저장이 거절되거나 그사이 다른 사람이 이관해도 다른 항목으로 바뀌지 않는다
  const groups = after ? from?.groups ?? [] : [];
  const pick = q.line ? groups.find((g) => g.mark === q.line) : groups[0];
  const fix = after && !!from?.fix; // 취소 계산서 등이 있어 먼저 정리해야 한다
  const lost = fix || (after && !!q.line && !pick);
  const items = after ? pick?.items ?? [] : from?.items ?? [];
  const fromSum = pick?.sum ?? items.reduce((s, i) => s + leadingAmount(i.money), 0);
  // 전환 뒤 직접 고르는 이관 원본은 계산서 항목이 남지 않은 프로젝트만이다(남아 있으면 「이관」으로만 옮긴다)
  const origins = after ? manual.filter((m) => !m.left) : manual;
  // 「이관」으로 열면 그 프로젝트의 클라이언트를 미리 선택한다
  const parties = Object.fromEntries(projects.map((p) => [p.value, p.client])), codes = Object.fromEntries(clients.map((c) => [c.num, c.client]));
  const owner = from && clients.find((c) => sameClient(c.client, parties[String(moved)]?.code ?? ""));
  return (
    <>
      <div className="head"><h1>리저브 계산서 등록</h1></div>
      <Flash q={q} />
      {(pick || lost) && (
        <>
          <h2>이관할 계산서 항목</h2>
          {fix ? <p className="error">{MOVE_FIX}</p> : lost && <p className="error">선택한 항목이 그사이 바뀌었거나 이미 이관되었습니다.</p>}
          {fix && <p><Link className="btn" href={`/projects/${moved}/edit`}>계산서 수정</Link></p>}
          {from && !fix && <p className="muted">{shownName(from.project_name)} · 등록하면 선택한 항목이 프로젝트의 계산서 발행에서 제외됩니다.</p>}
          {!fix && <div className="tbl-wrap m-cards">
            <table>
              <thead><tr><th>발행일</th><th className="l">계산서 내역</th><th className="n">합계</th><th><span className="sr">선택</span></th></tr></thead>
              <tbody>
                {groups.map((g, k) => (
                  <tr key={k}>
                    <td className="m-no">{showDate(g.date) || "날짜 없음"}</td>
                    <td className="wrap m-full" data-l="계산서 내역">{g.items.map((i, n) => <div key={n}>{[i.money, i.issuer, i.memo].filter(Boolean).join(" · ")}</div>)}</td>
                    <td className="n m-money"><span className="amt">{won(g.sum)}</span></td>
                    <td className="m-acts">{g === pick ? <b>선택됨</b> : <Link className="btn mini" href={moveUrl(moved, g.mark)}>선택</Link>}</td>
                  </tr>
                ))}
                {!groups.length && <tr><td colSpan={4} className="c muted m-full">이관할 항목이 없습니다.</td></tr>}
              </tbody>
            </table>
          </div>}
        </>
      )}
      {!lost && <ActionForm key={pick?.mark ?? ""} data-keep={`bill-new:${moved || ""}:${pick?.mark ?? ""}`} action={saveBill} className="panel form-grid">
        <Once />
        {pick && <input type="hidden" name="move" value={pick.mark} />}
        {pick && <input type="hidden" name="moved_from" value={from!.pro_num!} />}
        <input type="hidden" name="back" value={pick ? moveUrl(moved, pick.mark) : "/reserve/new"} />
        <fieldset className="fields">
          <legend>계산서</legend>
          <label className="span2"><FieldName req>클라이언트</FieldName>
            <select name="client_num" required defaultValue={owner?.num ?? ""}>
              <option value="" disabled>클라이언트 선택</option>
              {clients.map((c) => <option key={c.num} value={c.num}>{c.name}</option>)}
            </select>
          </label>
          <label><FieldName req>발행일</FieldName><DateInput name="issue_date" required defaultValue={items[0]?.date || kstTodayIso()} /></label>
          <label><FieldName req>계산서 금액</FieldName><MoneyInput name="total" required defaultValue={fromSum || ""} /></label>
          {!pick && <label className="span2">이관 원본 프로젝트
            <select name="moved_from" defaultValue={origins.some((m) => m === from) ? String(moved) : ""}>
              <option value="">없음(새로 받은 리저브)</option>
              {origins.map((m) => <option key={m.pro_num} value={m.pro_num ?? ""}>{shownName(m.project_name)}</option>)}
            </select>
          </label>}
          <label className="span2">메모<input name="bill_memo" maxLength={300} placeholder="섞인 계산서면 전체 금액·정해진 프로젝트 몫" /></label>
        </fieldset>
        <fieldset className="fields">
          <legend>첫 PO별 리저브</legend>
          <label>PO 번호<input name="po_no" maxLength={60} /></label>
          <FollowMoney name="amount" label="배정액" of="total" start={fromSum || ""} />
          <label className="span2">발생 프로젝트(잔액 전환분이면)
            <ClientFirstPick name="from_pro_num" options={projects} empty="없음(선결제분)" clients={codes} start={owner?.client.code ?? ""} />
          </label>
          <label className="span2">메모<input name="memo" maxLength={300} /></label>
        </fieldset>
        <SameBillAsk list={same} />
        <div className="actions">
          <OriginSubmit pros={["moved_from", "from_pro_num"]} clients={codes} parties={parties} ask="등록하시겠습니까?">등록</OriginSubmit>
          <a className="btn" href="/reserve">취소</a>
        </div>
      </ActionForm>}
    </>
  );
}
