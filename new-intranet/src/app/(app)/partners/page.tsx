import { ListCols } from "@/components/ListCols";
import { FieldName } from "@/components/FieldName";
import { cases } from "@/lib/money";
import { keepNum } from "@/lib/keepNum";
import { Why } from "@/components/Why";
import { orDash } from "@/components/Dash";
import { requireUser } from "@/lib/session";
import { PARTNER_SORT, PARTNER_VER, partnerList, partnerPage, partnerRenamePreview, partnersInUse, partnerWithAcc, type PartnerFilter } from "@/lib/repo/masters";
import { verOf } from "@/lib/action";
import { redirect } from "next/navigation";
import { idOf, qs, rowBack, sp } from "@/lib/form";
import { Once } from "@/components/Once";
import { Flash } from "@/components/Flash";
import { Pager } from "@/components/Pager";
import { getSettings } from "@/lib/settings";
import { removePartner, savePartner, togglePartner } from "./actions";
import { DelButton } from "@/components/DelButton";
import { ConfirmButton } from "@/components/Confirm";
import { PartnerNames } from "@/components/PartnerNames";
import { namesList } from "@/lib/namesFrom";
import { SimilarNameInput } from "@/components/SimilarNameInput";
import { paymentCounts } from "@/lib/repo/payments";
import { showBizNo } from "@/lib/partnerRules";
import { SortHead, SortTh, type SortCtx } from "@/components/SortTh";
import { parseSort, sortParams } from "@/lib/sort";

import { PAY_COMPANY_MAX, PAY_CONTACT_MAX } from "@/lib/rules";
import { rawAccountNote } from "@/lib/bankAccount";
import { ActionForm } from "@/components/ActionForm";
import { PartnerAccount } from "@/components/AccountFields";
import { canName, EmptyActs } from "@/components/EmptyList";
import { auditView } from "@/lib/audit";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "업체 등록" };

/** 업체명을 바꾸면 함께 바뀌는 것 안내 (저장 전, masters.partnerRenamePreview) */
const renameNote = (r: { twins: number; accounts: number[]; moved: number; locked: number }) => [
  r.accounts.length ? `업체명을 바꾸면 같은 사업자등록번호의 다른 계좌 등록 ${r.accounts.length}건의 업체명도 함께 바뀝니다.` : "",
  r.twins ? `같은 업체명의 다른 등록이 ${r.twins}곳 더 있어, 업체명을 바꿔도 견적 항목의 업체명은 바뀌지 않습니다.` : "",
  !r.twins && (r.moved || r.locked) ? `업체명을 바꾸면 페이먼트를 올리기 전인 견적 항목 ${r.moved}건의 업체명도 함께 바뀝니다.` : "",
  !r.twins && r.locked ? `승인이 끝난 프로젝트의 항목 ${r.locked}건은 예전 업체명 그대로 둡니다.` : "",
].filter(Boolean).join(" ");

export default async function PartnersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // 화면 틀(layout)의 로그인 확인만 믿으면 안 된다: 틀과 화면이 따로 그려져, 로그인하지 않은 요청에도 목록(계좌번호 포함)이 응답에 실려 나간다
  const me = await requireUser();
  const q = sp(await searchParams);
  const PER = (await getSettings()).perPartners;
  const page = Math.min(100000, Math.max(1, Math.floor(Number(q.page)) || 1));
  /** 입금 계좌로 쓸 수 없는 업체만 보기 */
  const noacc = q.noacc === "1" ? "1" : undefined;
  const f: PartnerFilter = { q: q.q ?? "", any: q.any, noAcc: !!noacc };
  const sort = parseSort(q, PARTNER_SORT);
  const sp2 = sortParams(sort);
  const sc: SortCtx = { base: "/partners", params: { q: q.q, any: q.any, noacc }, sort };
  const { list, total } = await partnerPage(f, (page - 1) * PER, PER, sort);
  const lastPage = Math.max(1, Math.ceil(total / PER));
  if (page > lastPage) redirect("/partners" + qs({ q: q.q, any: q.any, noacc, ...sp2, page: lastPage, new: q.new, edit: q.edit, msg: q.msg, error: q.error }));
  const edit = idOf(q.edit) ? await partnerWithAcc(idOf(q.edit)) : undefined;
  const word = q.q || q.any || "";
  const showForm = !!edit || !!q.new; // 실행가 화면의 「업체 등록」은 new 에 업체명을 담아 연다
  const [names, rename, pays, used] = await Promise.all([
    showForm ? partnerList() : [],
    edit ? partnerRenamePreview(edit) : undefined,
    paymentCounts(list.map((p) => p.company ?? ""), me),
    partnersInUse(list),
  ]);
  const ea = edit?.acc;
  // 계좌가 보이는 화면을 연 기록(「열람」): 목록은 무엇을 찾아 몇 쪽을 봤는지, 수정 화면은 어느 업체인지
  await auditView(me, { kind: "partner", title: "업체 목록", note: `${q.q ? `검색어 「${q.q.slice(0, 100)}」 · ` : ""}${q.any ? `통합 검색 「${q.any.slice(0, 100)}」 · ` : ""}${noacc ? "입금 계좌 없는 업체만 · " : ""}${page}페이지 · ${list.length}곳` });
  if (edit) await auditView(me, { kind: "partner", num: edit.num, title: edit.company ?? "", note: "업체 수정 화면" });
  // 저장·삭제 뒤에도 보던 검색·쪽으로 돌아온다
  const keep = { q: q.q, any: q.any, noacc, ...sp2, page: page > 1 ? page : undefined };
  const back = "/partners" + qs(keep);
  const backOf = rowBack("/partners", keep, edit?.num, showForm);
  return (
    <div className="m-page">
      <div className="head">
        <h1>업체 등록</h1>
        {!showForm && <a className="btn primary" href={"/partners" + qs({ ...keep, new: 1 })}>업체 등록</a>}
      </div>
      <Flash q={q} />
      {showForm && <div className="panel">
        <h2>{edit ? "업체 수정" : "새 업체"}</h2>
        <p className="muted mt0 mb8">은행·계좌번호·예금주를 모두 입력해야 페이먼트를 만들 수 있습니다.</p>
        {/* 등록 양식(균형-05): 다른 등록 화면과 같은 4칸 격자, 버튼은 맨 아래 줄에 따로(예전엔 검정 저장 단추가 입력칸 사이에 끼어 있었다) */}
        <ActionForm data-keep={edit ? undefined : `partner-new:${q.new ?? ""}`} data-item={edit ? `partner:${edit.num}` : undefined} ver={edit ? verOf(edit, PARTNER_VER) : undefined} action={savePartner} className="form-grid">
          <input type="hidden" name="num" value={edit?.num ?? ""} />
          <input type="hidden" name="back" value={back} />
          {!edit && <Once />}
          <fieldset className="fields">
            <SimilarNameInput label="업체명" name="company" defaultValue={edit?.company ?? ""} prefill={!edit && q.new !== "1" && (q.new ?? "").length <= PAY_COMPANY_MAX ? q.new : undefined} maxLength={Math.max(PAY_COMPANY_MAX, (edit?.company ?? "").length)} what="업체" bizNo={edit?.biz_no ?? ""}
              others={names.filter((n) => n.num !== edit?.num).map((n) => ({ num: n.num, name: n.company, note: Number(n.stopped) ? "사용 중지" : undefined, along: rename?.accounts.includes(n.num) || undefined }))}
              note={rename && renameNote(rename)} noteApart={rename && renameNote(rename.apart)} />
            <label><FieldName req={!(edit && !edit.biz_no)}>사업자등록번호</FieldName><input name="biz_no" defaultValue={showBizNo(edit?.biz_no)} maxLength={20} inputMode="numeric" placeholder="예: 123-45-67891" /></label>
            <label className="inline"><input type="checkbox" name="no_biz" value="1" defaultChecked={!!Number(edit?.no_biz)} /> 사업자 아님 (프리랜서 등)</label>
            <label>담당자<input name="contact_name" defaultValue={edit?.contact_name ?? ""} maxLength={Math.max(PAY_CONTACT_MAX, (edit?.contact_name ?? "").length)} /></label>
            <label>전화<input name="contact_phone" defaultValue={edit?.contact_phone ?? ""} maxLength={Math.max(PAY_CONTACT_MAX, (edit?.contact_phone ?? "").length)} /></label>
            <label>휴대폰<input name="contact_hphone" defaultValue={edit?.contact_hphone ?? ""} maxLength={Math.max(PAY_CONTACT_MAX, (edit?.contact_hphone ?? "").length)} /></label>
            {/* 지문(PARTNER_VER)과 같은 때 읽은 값을 보여 준다 */}
            <PartnerAccount bank={edit?.bank ?? ""} account={edit?.account_no ?? ""} holder={edit?.holder ?? ""} />
            {edit && ea && !ea.sure && ea.raw && <small className="error wide">예전 계좌 칸 「{ea.raw}」을 자동으로 나눴습니다. 맞는지 확인해 주세요. ({ea.note})</small>}
          </fieldset>
          <div className="actions">
            <button className="btn primary" type="submit">{edit ? "저장" : "등록"}</button>
            <a className="btn" href={back}>취소</a>
          </div>
        </ActionForm>
      </div>}
      <form className="filters one" method="get">
        <label className="wide">검색<input name="q" defaultValue={q.q ?? ""} data-list={namesList("partners")} placeholder="업체명·담당자·예금주·계좌·전화·사업자번호" size={34} maxLength={100} /></label>
        <PartnerNames from="partners" />
        <label className="inline"><input type="checkbox" name="noacc" value="1" defaultChecked={!!noacc} /> 입금 계좌 없는 업체만</label>
        {q.any && <input type="hidden" name="any" value={q.any} />}
        {sort && <><input type="hidden" name="sort" value={sort.key} /><input type="hidden" name="dir" value={sort.dir} /></>}
        <button className="btn" type="submit">검색</button>
        {(q.q || q.any || noacc) && <a className="btn" href={"/partners" + qs(sp2)}>전체 보기</a>}
        <span className="f-count"><b>{cases(total)}</b></span>
      </form>
      <p className="muted f-count-m">{cases(total)}</p>
      <div className="tbl-wrap m-cards">
        <table className="cols-partners">
          <ListCols of="partners" />
          <SortHead ctx={sc}><tr><th>번호</th><SortTh k="company" ctx={sc} className="l">업체명</SortTh><SortTh k="contact" ctx={sc}>담당자</SortTh><th>전화</th><th>휴대폰</th><SortTh k="bank" ctx={sc}>은행</SortTh><th>계좌번호</th><SortTh k="holder" ctx={sc} className="l">예금주</SortTh><th>사업자등록번호</th><th className="c">페이먼트</th><th className="l">관리</th></tr></SortHead>
          <tbody>
            {list.map((p, i) => (
              <tr key={p.num}>
                <td className="m-no keep" data-l="번호">{total - (page - 1) * PER - i}</td>
                <td className="l m-title">{p.company}{Number(p.stopped) ? <span className="sub">사용 중지</span> : null}</td>
                <td data-l="담당자">{orDash(p.contact_name)}</td>
                <td className={keepNum(p.contact_phone, 13)} data-l="전화">{orDash(p.contact_phone)}</td>
                <td className={keepNum(p.contact_hphone, 13)} data-l="휴대폰">{orDash(p.contact_hphone)}</td>
                {(() => {
                  const a = p.acc, raw = rawAccountNote(a);
                  const miss = (v?: string) => (v ? v : <span className="error">비어 있음</span>);
                  return (
                    <>
                      <td className="nowrap name-cell" data-l="은행">{miss(a.bank)}</td>
                      <td className={keepNum(a.account, 17)} data-l="계좌번호">{miss(a.account)}</td>
                      <td className="wrap" data-l="예금주">{miss(a.holder)}{raw ? <Why className="sub error" text={raw}>확인 필요</Why> : null}</td>
                    </>
                  );
                })()}
                <td className="nowrap keep" data-l="사업자등록번호">{p.biz_no ? showBizNo(p.biz_no) : Number(p.no_biz) ? "사업자 아님" : orDash("")}</td>
                <td className="c k" data-l="페이먼트">{pays(p.company) ? <a href={"/payments" + qs({ company: p.company ?? "", gyear: "all" })} aria-label={`${p.company ?? ""} 페이먼트 ${pays(p.company)}건 보기`}>{cases(pays(p.company))}</a> : orDash("")}</td>
                <td className="row-actions m-acts">
                  <a className="btn mini" href={"/partners" + qs({ ...keep, edit: p.num })} aria-label={`${p.company ?? ""} 수정`}>수정</a>
                  <ActionForm action={togglePartner}>
                    <input type="hidden" name="num" value={p.num} />
                    <input type="hidden" name="back" value={backOf(p.num)} />
                    <input type="hidden" name="stop" value={Number(p.stopped) ? "0" : "1"} />
                    {Number(p.stopped)
                      ? <button className="btn mini" type="submit" aria-label={`${p.company ?? ""} 다시 사용`}>다시 사용</button>
                      : <ConfirmButton className="btn mini" ariaLabel={`${p.company ?? ""} 사용 중지`} message={`「${p.company ?? ""}」 업체를 사용 중지하시겠습니까?\n이미 입력된 견적 항목과 페이먼트는 그대로 유지되고, 새 견적 항목에서만 선택할 수 없게 됩니다.\n같은 업체명의 다른 등록이 사용 중이면 계속 선택할 수 있습니다.`}>사용 중지</ConfirmButton>}
                  </ActionForm>
                  <ActionForm data-drops={`partner:${p.num}`} ver={verOf(p, PARTNER_VER)} action={removePartner}>
                    <input type="hidden" name="num" value={p.num} />
                    <input type="hidden" name="back" value={backOf(p.num, true)} />
                    <DelButton message={`「${p.company ?? ""}」 업체를 삭제하시겠습니까?`} what={p.company ?? "업체"} off={used.has(p.num)} />
                  </ActionForm>
                </td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan={11} className="c muted m-full">{word
              ? <EmptyActs text={`「${word}」에 맞는 업체가 없습니다.`} acts={[canName(word, PAY_COMPANY_MAX) && !noacc && !showForm && [`「${word}」 등록`, "/partners" + qs({ ...keep, new: word })]]} />
              : noacc ? "입금 계좌가 없는 업체가 없습니다." : "등록된 업체가 없습니다."}</td></tr>}
          </tbody>
        </table>
      </div>
      <Pager base="/partners" page={page} total={total} per={PER} params={{ q: q.q ?? "", noacc: noacc ?? "", ...sp2 }} />
    </div>
  );
}
