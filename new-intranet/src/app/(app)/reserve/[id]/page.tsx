import Link from "next/link";
import { ReserveState } from "@/components/ReserveState";
import { FieldName } from "@/components/FieldName";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { snapshot } from "@/lib/db";
import { canSeeProject, isAdminTeam, type Member } from "@/lib/roles";
import { getSettings } from "@/lib/settings";
import { idOf, sp, withMsg } from "@/lib/form";
import { signedAmount, won } from "@/lib/money";
import { showDate, showStamp } from "@/lib/dates";
import { clientFirst, LAST_RESERVE, type Party, removalEffect, RESERVE_GONE } from "@/lib/reserveRules";
import { getReserve, listReserves, listUses, projectChoices, reserveTargetVer, reserveVer, verOfUse, type Use } from "@/lib/repo/reserve";
import { Flash } from "@/components/Flash";
import { Once } from "@/components/Once";
import { ActionForm } from "@/components/ActionForm";
import { MoneyInput } from "@/components/AmountInput";
import { StartMoney } from "@/components/StartMoney";
import { UseKind } from "@/components/UseKind";
import { ProjectPick } from "@/components/ProjectPick";
import { OriginSubmit, UseSubmit } from "@/components/ReserveSubmit";
import { DelButton } from "@/components/DelButton";
import { FixSubmit } from "@/components/FixSubmit";
import { cutoverDone } from "@/lib/cutover";
import { getProject } from "@/lib/repo/projects";
import { getCarry } from "@/lib/repo/carry";
import { baseYearOf, reserveYears } from "@/lib/carryRules";
import { listCode } from "@/lib/projectCode";
import { correctUse, removeReserve, removeUse, saveReserve, saveUse, toggleUse } from "../actions";
import { ProjName, ReserveClosed } from "../parts";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "PO별 리저브" };

/**
 * PO별 리저브 한 건(PO 하나): 사용 내역과 잔액. 관리팀은 프로젝트에 지정(사용 예정)·확정·환불·조정을 적는다.
 * 전환이 끝나기 전의 사용 기록은 장부 전용이다(매출은 그 프로젝트 계산서 칸이 센다). 전환 뒤에는 사용 내역이 그 프로젝트의 계산서 합계에 들어가고,
 * 예정·확정은 대표의 프로젝트 완료 승인이 정한다. 금액은 「금액 정정」으로만 바꾼다(12-31 사용자 결정).
 */
export default async function ReservePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireUser();
  const admin = isAdminTeam(me);
  if (!(await getSettings()).reserveOn) return <ReserveClosed admin={admin} />;
  const id = idOf((await params).id);
  const q = sp(await searchParams);
  return snapshot(() => reserveView(me, id, q)); // 읽는 것 전부를 한 시점으로(재-26)
}

async function reserveView(me: Member, id: number, q: Record<string, string>) {
  const admin = isAdminTeam(me);
  const r = id ? await getReserve(id) : undefined;
  // 다른 사람이 지운 리저브면 까닭 없는 「없는 주소」 대신 목록에서 알린다(5차 검토 81)
  if (!r) redirect(withMsg("/reserve?tab=each", RESERVE_GONE, "error"));
  const [uses, projects, siblings, after] = await Promise.all([listUses({ reserve: id }), admin ? projectChoices() : Promise.resolve([]), listReserves({ bill: r.bill_id }), cutoverDone()]);
  const client: Party = { code: r.client_code, name: r.client_name ?? "" };
  const choices = clientFirst(projects, client.code); // 이 클라이언트의 프로젝트를 맨 위에
  const parties = Object.fromEntries(projects.map((p) => [p.value, p.client]));
  const done = Object.fromEntries(projects.flatMap((p) => (p.done ? [[p.value, { head: nameYears(p.done.name, reserveYears(r.issue_date, p.done.event)), billed: p.done.billed }]] : [])));
  const back = `/reserve/${id}`;
  const fix = admin && after ? uses.find((u) => u.kind === "사용" && u.id === idOf(q.fix)) : undefined;
  return (
    <>
      <div className="head">
        <h1>PO별 리저브 · {r.po_no || "(PO 없음)"}</h1>
        <div className="row-actions"><Link className="btn" href={`/reserve/bill/${r.bill_id}`}>계산서로</Link></div>
      </div>
      <Flash q={q} />
      <div className="stats">
        <span className="stat"><span>클라이언트</span><b>{r.client_name ?? `삭제된 클라이언트(#${r.client_num})`}</b></span>
        <span className="stat"><span>발행일</span><b>{showDate(r.issue_date)}</b></span>
        <span className="stat"><span>발생 프로젝트</span><b><ProjName p={r.from} me={me} /></b></span>
        <span className="stat"><span>배정액</span><b>{won(r.amount)}원</b></span>
        <span className="stat"><span>사용 예정</span><b>{won(r.planned)}원</b></span>
        <span className="stat"><span>잔액</span><b className="key">{won(r.left)}원</b> · <ReserveState left={r.left} uses={r.use_n} /></span>
      </div>
      {r.memo && <p className="muted">메모: {r.memo}</p>}

      <div className="tbl-wrap m-cards">
        <table>
          <thead><tr><th>등록일시</th><th>종류</th><th className="l">프로젝트</th><th className="n">금액</th><th>예정·확정</th><th className="l">근거</th><th>등록자</th>{admin && <th>관리</th>}</tr></thead>
          <tbody>
            {uses.map((u) => (
              <tr key={u.id}>
                <td className="m-no">{showStamp(u.created_at)}</td>
                <td className="m-title">{u.kind}</td>
                <td className="l m-full" data-l="프로젝트"><ProjName p={u.project} me={me} /></td>
                <td className="n m-money"><span className="amt">{u.kind === "조정" ? signedAmount(u.amount) : won(u.amount)}</span>{u.was_amount !== null && canSeeProject(me, u.project) && <span className="sub">정정 전 {won(u.was_amount)}</span>}</td>
                <td data-l="예정·확정">{u.state}</td>
                <td className="wrap m-full" data-l="근거">{u.basis}{u.fix_why && canSeeProject(me, u.project) && <span className="sub">정정 사유: {u.fix_why}</span>}</td>
                <td data-l="등록자">{u.by_name}</td>
                {admin && (
                  <td className="row-actions m-acts">
                    {u.kind === "사용" && after && <Link className="btn mini" href={`${back}?fix=${u.id}#fix`}>금액 정정</Link>}
                    {u.kind === "사용" && !after && (
                      <ActionForm action={toggleUse}>
                        <input type="hidden" name="id" value={u.id} />
                        <input type="hidden" name="back" value={back} />
                        <input type="hidden" name="reserve_id" value={id} />
                        <input type="hidden" name="state" value={u.state === "예정" ? "확정" : "예정"} />
                        <button className="btn mini" type="submit">{u.state === "예정" ? "확정" : "예정으로"}</button>
                      </ActionForm>
                    )}
                    {!(after && u.kind === "사용" && u.state === "확정" && !u.project.gone) && <ActionForm data-drops={`use:${u.id}`} ver={verOfUse(u)} action={removeUse}>
                      <input type="hidden" name="id" value={u.id} />
                      <input type="hidden" name="back" value={back} />
                      <input type="hidden" name="reserve_id" value={id} />
                      <DelButton message={`이 ${u.kind} 내역(${u.kind === "조정" ? signedAmount(u.amount) : won(u.amount)}원)을 삭제하시겠습니까?\n잔액이 그만큼 ${removalEffect(u.amount).will}.`} what={`${u.kind} 내역`} off={u.amount < 0 && r.left + u.amount < 0} />
                    </ActionForm>}
                  </td>
                )}
              </tr>
            ))}
            {!uses.length && <tr><td colSpan={admin ? 8 : 7} className="c muted m-full">사용 내역이 없습니다. 잔액 전부 지정 대기입니다.</td></tr>}
          </tbody>
        </table>
      </div>

      {fix && (await FixPanel({ u: fix, back, reserveId: id, left: r.left, issued: r.issue_date }))}

      {admin && (
        <>
          <div className="panel">
            <h2>사용 내역 등록</h2>
            <ActionForm data-item={`reserve:${r.id}`} ver={reserveTargetVer(r)} action={saveUse} className="form-grid">
              <Once />
              <input type="hidden" name="reserve_id" value={id} />
              <input type="hidden" name="back" value={back} />
              <input type="hidden" name="done_ok" />
              <fieldset className="fields">
                <UseKind key={r.left > 0 ? "on" : "off"} start={r.left > 0 ? "사용" : "조정"} money={<StartMoney name="use_amount" label="금액" start={r.left > 0 ? r.left : ""} neg />}>
                  {!after && <label>예정·확정
                    <select name="state" defaultValue="예정"><option>예정</option><option>확정</option></select>
                  </label>}
                  <label className="span2"><FieldName req>사용 프로젝트</FieldName>
                    <ProjectPick name="pro_num" options={choices} defaultValue="" empty="프로젝트 선택" />
                  </label>
                </UseKind>
                <label className="span2">근거<input name="basis" maxLength={300} placeholder="클라이언트 메일 날짜 등" /></label>
              </fieldset>
              <div className="actions"><UseSubmit client={client} parties={parties} done={done}>등록</UseSubmit></div>
            </ActionForm>
          </div>
          <div className="panel">
            <h2>PO별 리저브 수정</h2>
            <ActionForm data-item={`reserve:${r.id}`} ver={reserveVer(r)} action={saveReserve} className="form-grid">
              <input type="hidden" name="id" value={id} />
              <input type="hidden" name="bill_id" value={r.bill_id} />
              <input type="hidden" name="back" value={back} />
              <fieldset className="fields">
                <label>PO 번호<input name="po_no" maxLength={60} defaultValue={r.po_no} /></label>
                <label><FieldName req>배정액</FieldName><MoneyInput name="amount" required defaultValue={r.amount} /></label>
                <label className="span2">발생 프로젝트(잔액 전환분이면)
                  <ProjectPick name="from_pro_num" options={r.from.pro_num !== null && !projects.some((p) => p.value === String(r.from.pro_num)) ? [{ value: String(r.from.pro_num), label: `#${r.from.pro_num}` }, ...choices] : choices} defaultValue={r.from.pro_num === null ? "" : String(r.from.pro_num)} empty="없음(선결제분)" />
                </label>
                <label className="span2">메모<input name="memo" maxLength={300} defaultValue={r.memo} /></label>
              </fieldset>
              <div className="actions"><OriginSubmit pros={["from_pro_num"]} client={client} parties={parties} ask="저장하시겠습니까?">저장</OriginSubmit></div>
            </ActionForm>
            {r.use_n === 0 && (siblings.length > 1
              ? (
                <ActionForm data-drops={`reserve:${r.id}`} ver={reserveVer(r)} action={removeReserve} className="actions">
                  <input type="hidden" name="id" value={id} />
                  <DelButton label message="이 PO별 리저브를 삭제하시겠습니까?" what="PO별 리저브" />
                </ActionForm>
              )
              : <p className="muted">{LAST_RESERVE}</p>)}
          </div>
        </>
      )}
    </>
  );
}

/** 확인 창의 첫 줄: 프로젝트와 매출 연도(금액 정정·사용 내역 등록이 같이 쓴다) */
const nameYears = (name: string, years: string) => `${name}${years ? ` · 매출 연도 ${years}` : ""}`;

/** 「금액 정정」 칸: 어느 프로젝트의 어느 해 매출이 바뀌는지 저장하기 전에 보인다. 목록과 같은 시점에 읽도록 `await`로 부른다 */
async function FixPanel({ u, back, reserveId, left, issued }: { u: Use; back: string; reserveId: number; left: number; issued: string }) {
  const pro = u.project.pro_num;
  const [p, carry] = pro ? await Promise.all([getProject(pro), getCarry(pro)]) : [undefined, undefined];
  const name = p ? `${listCode(p.project_name).code ? `[${listCode(p.project_name).code}] ` : ""}${listCode(p.project_name).rest}` : `삭제된 프로젝트(#${pro})`;
  const years = reserveYears(issued, carry?.to_year ?? baseYearOf(p?.project_edate, p?.project_name));
  const form = `fix-${u.id}`;
  return (
    <div className="panel" id="fix">
      <h2>금액 정정</h2>
      <div className="stats">
        <span className="stat"><span>사용 프로젝트</span><b>{name}</b></span>
        {years ? <span className="stat"><span>매출 연도</span><b>{years}</b></span> : null}
        <span className="stat"><span>현재 금액</span><b>{won(u.amount)}원</b> · {u.state}</span>
        <span className="stat"><span>정정 가능 금액</span><b>{won(left + u.amount)}원까지</b></span>
      </div>
      <ActionForm id={form} data-item={`use:${u.id}`} ver={verOfUse(u)} action={correctUse} className="form-grid">
        <input type="hidden" name="id" value={u.id} />
        <input type="hidden" name="reserve_id" value={reserveId} />
        <input type="hidden" name="back" value={back} />
        <fieldset className="fields">
          <label><FieldName req>정정 금액</FieldName><MoneyInput name="fix_amount" required defaultValue={u.amount} /></label>
          <label className="span2"><FieldName req>정정 사유</FieldName><input name="fix_why" required maxLength={300} /></label>
        </fieldset>
        <div className="actions">
          <FixSubmit form={form} now={u.amount} head={nameYears(name, years)} tail={u.state === "확정" ? `계산서 합계와 ${years ? "위 연도의 " : ""}매출이 함께 바뀝니다.` : "계산서 합계가 함께 바뀝니다."} />
          <Link className="btn" href={back}>취소</Link>
        </div>
      </ActionForm>
    </div>
  );
}
