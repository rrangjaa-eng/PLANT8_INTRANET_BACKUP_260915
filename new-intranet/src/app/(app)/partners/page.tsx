import { PARTNER_NAME_MAX } from "@/lib/rules";
import { Why } from "@/components/Why";
import { orDash } from "@/components/Dash";
import { requireUser } from "@/lib/session";
import { countPartners, getPartner, listPartners, PARTNER_SORT, PARTNER_VER } from "@/lib/repo/masters";
import { verOf } from "@/lib/action";
import { redirect } from "next/navigation";
import { idOf, qs, sp } from "@/lib/form";
import { Once } from "@/components/Once";
import { Flash } from "@/components/Flash";
import { Pager } from "@/components/Pager";
import { getSettings } from "@/lib/settings";
import { removePartner, savePartner } from "./actions";
import { DelButton } from "@/components/DelButton";
import { SortTh, type SortCtx } from "@/components/SortTh";
import { parseSort, sortParams } from "@/lib/sort";

import { partnerAccounts } from "@/lib/repo/accounts";
import { BANK_NAMES } from "@/lib/bankAccount";
import { ActionForm } from "@/components/ActionForm";
import { auditView } from "@/lib/audit";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "업체등록" };

export default async function PartnersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // 화면 틀(layout)의 로그인 확인만 믿으면 안 된다: 틀과 화면이 따로 그려져, 로그인하지 않은 요청에도 목록(계좌번호 포함)이 응답에 실려 나간다
  const me = await requireUser();
  const q = sp(await searchParams);
  const PER = (await getSettings()).perPartners;
  const page = Math.min(100000, Math.max(1, Math.floor(Number(q.page)) || 1));
  const sort = parseSort(q, PARTNER_SORT);
  const sp2 = sortParams(sort);
  const sc: SortCtx = { base: "/partners", params: { q: q.q }, sort };
  const [list, total] = await Promise.all([listPartners(q.q ?? "", (page - 1) * PER, PER, sort), countPartners(q.q ?? "")]);
  const lastPage = Math.max(1, Math.ceil(total / PER));
  if (page > lastPage) redirect("/partners" + qs({ q: q.q, ...sp2, page: lastPage, msg: q.msg, error: q.error }));
  const edit = idOf(q.edit) ? await getPartner(idOf(q.edit)) : undefined;
  const accs = await partnerAccounts([...list.map((p) => p.num), ...(edit ? [edit.num] : [])]);
  const ea = edit ? accs.get(edit.num) : undefined;
  // 계좌가 보이는 화면을 연 기록(「열람」): 목록은 무엇을 찾아 몇 쪽을 봤는지, 수정 화면은 어느 업체인지
  await auditView(me, { kind: "partner", title: "업체 목록", note: `${q.q ? `검색어 「${q.q.slice(0, 100)}」 · ` : ""}${page}페이지 · ${list.length}곳` });
  if (edit) await auditView(me, { kind: "partner", num: edit.num, title: edit.company ?? "", note: "업체 수정 화면" });
  // 저장·삭제 뒤에도 보던 검색·쪽으로 돌아온다
  const back = "/partners" + qs({ q: q.q, ...sp2, page: page > 1 ? page : undefined });
  return (
    <>
      <div className="head"><h1>업체등록</h1></div>
      <Flash q={q} />
      <div className="panel">
        <h2>{edit ? "업체 수정" : "새 업체"}</h2>
        <p className="muted mt0 mb8">페이먼트의 은행·계좌번호·예금주는 여기 값으로 채워집니다. 셋 중 하나라도 비면 그 업체로는 페이먼트를 만들 수 없습니다. 업체명은 견적 항목과 똑같이 적어 주세요.</p>
        {/* 등록 양식(균형-05): 다른 등록 화면과 같은 4칸 격자, 버튼은 맨 아래 줄에 따로(예전엔 검정 「저장」이 입력칸 사이에 끼어 있었다) */}
        <ActionForm ver={edit ? verOf(edit, PARTNER_VER) : undefined} action={savePartner} className="form-grid">
          <input type="hidden" name="num" value={edit?.num ?? ""} />
          <input type="hidden" name="back" value={back} />
          {!edit && <Once />}
          <fieldset className="fields">
            <label className="span2">업체명<input name="company" defaultValue={edit?.company ?? ((q.new ?? "").length > PARTNER_NAME_MAX ? "" : q.new)} required maxLength={PARTNER_NAME_MAX} /></label>
            <label>담당자<input name="contact_name" defaultValue={edit?.contact_name ?? ""} maxLength={100} /></label>
            <label>전화<input name="contact_phone" defaultValue={edit?.contact_phone ?? ""} maxLength={100} /></label>
            <label>휴대폰<input name="contact_hphone" defaultValue={edit?.contact_hphone ?? ""} maxLength={100} /></label>
            <label>은행<input name="bank" list="bank-names" defaultValue={ea?.bank ?? ""} maxLength={30} placeholder="예: 신한은행" /></label>
            <label>계좌번호<input name="account_no" defaultValue={ea?.account ?? ""} maxLength={40} inputMode="numeric" pattern="\s*[0-9][0-9\s\-]*\s*" title="숫자와 - 만 적어 주세요." placeholder="숫자와 - 만" /></label>
            <label>예금주<input name="holder" defaultValue={ea?.holder ?? ""} maxLength={100} /></label>
            {edit && ea && !ea.sure && ea.raw && <small className="error wide">예전 계좌 칸 「{ea.raw}」을 자동으로 나눴습니다. 맞는지 확인해 주세요. ({ea.note})</small>}
          </fieldset>
          <datalist id="bank-names">{BANK_NAMES.map((b) => <option key={b} value={b} />)}</datalist>
          <div className="actions">
            <button className="btn primary" type="submit">저장</button>
            {edit && <a className="btn" href={back}>취소</a>}
          </div>
        </ActionForm>
      </div>
      <form className="filters one" method="get">
        <label>찾기<input name="q" defaultValue={q.q ?? ""} placeholder="업체명·담당자·예금주" size={20} maxLength={100} /></label>
        {sort && <><input type="hidden" name="sort" value={sort.key} /><input type="hidden" name="dir" value={sort.dir} /></>}
        <button className="btn" type="submit">검색</button>
        {q.q && <a className="btn" href={"/partners" + qs(sp2)}>전체 보기</a>}
        <span className="f-count"><b>{total.toLocaleString()}건</b></span>
      </form>
      <p className="muted f-count-m">{total.toLocaleString()}건</p>
      <div className="tbl-wrap">
        <table>
          <thead><tr><th>번호</th><SortTh k="company" ctx={sc}>업체명</SortTh><SortTh k="contact" ctx={sc}>담당자</SortTh><th>전화</th><th>휴대폰</th><SortTh k="bank" ctx={sc}>은행</SortTh><th>계좌번호</th><SortTh k="holder" ctx={sc}>예금주</SortTh><th>관리</th></tr></thead>
          <tbody>
            {list.map((p, i) => (
              <tr key={p.num}>
                <td>{total - (page - 1) * PER - i}</td>
                <td>{p.company}</td>
                <td>{orDash(p.contact_name)}</td>
                <td>{orDash(p.contact_phone)}</td>
                <td>{orDash(p.contact_hphone)}</td>
                {(() => {
                  const a = accs.get(p.num);
                  const miss = (v?: string) => (v ? v : <span className="error">비어 있음</span>);
                  return (
                    <>
                      <td className="nowrap">{miss(a?.bank)}</td>
                      <td className="nowrap">{miss(a?.account)}</td>
                      <td className="wrap">{miss(a?.holder)}{a && !a.sure && a.raw && a.bank && a.account && a.holder ? <Why className="sub error" text={`예전 계좌 칸: ${a.raw} (${a.note})`}>확인 필요</Why> : null}</td>
                    </>
                  );
                })()}
                <td className="row-actions">
                  <a className="btn mini" href={"/partners" + qs({ q: q.q, ...sp2, page: page > 1 ? page : undefined, edit: p.num })} aria-label={`${p.company ?? ""} 수정`}>수정</a>
                  <ActionForm action={removePartner}>
                    <input type="hidden" name="num" value={p.num} />
                    <input type="hidden" name="back" value={back} />
                    <DelButton message={`「${p.company ?? ""}」 업체를 삭제하시겠습니까?`} what={p.company ?? "업체"} />
                  </ActionForm>
                </td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan={9} className="c muted">{q.q ? `「${q.q}」에 맞는 업체가 없습니다.` : "등록된 업체가 없습니다."}</td></tr>}
          </tbody>
        </table>
      </div>
      <Pager base="/partners" page={page} total={total} per={PER} params={{ q: q.q ?? "", ...sp2 }} />
    </>
  );
}
