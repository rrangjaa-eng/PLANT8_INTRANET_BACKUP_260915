import { CARD_MASTER_SORT, CARD_MASTER_VER, cardUseCounts, getCard, listCards } from "@/lib/repo/masters";
import { FieldName } from "@/components/FieldName";
import { verOf } from "@/lib/action";
import { SortHead, SortTh, type SortCtx } from "@/components/SortTh";
import { parseSort, sortParams } from "@/lib/sort";

import { requireMgmt } from "@/lib/session";
import { idOf, qs, rowBack, sp } from "@/lib/form";
import { Once } from "@/components/Once";
import { Flash } from "@/components/Flash";
import { removeCard, saveCard, toggleCard } from "./actions";
import { ConfirmButton } from "@/components/Confirm";
import { DelButton } from "@/components/DelButton";
import { ActionForm } from "@/components/ActionForm";
import { FirstFocus } from "@/components/FirstFocus";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "보유 법인카드" };

export default async function CardMasterPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireMgmt();
  const q = sp(await searchParams);
  const sort = parseSort(q, CARD_MASTER_SORT);
  const list = await listCards(sort), used = await cardUseCounts(list.map((c) => c.card_num));
  const keep = sortParams(sort);
  const back = "/cards/master" + qs(keep);
  const sc: SortCtx = { base: "/cards/master", params: {}, sort };
  const edit = idOf(q.edit) ? await getCard(idOf(q.edit)) : undefined;
  const showForm = !!edit || q.new === "1";
  const backOf = rowBack("/cards/master", keep, edit?.num, showForm);
  return (
    <div className="m-page">
      <div className="head">
        <h1>보유 법인카드</h1>
        {!showForm && <a className="btn primary" href={"/cards/master" + qs({ ...keep, new: 1 })}>법인카드 등록</a>}
      </div>
      <Flash q={q} />
      {showForm && <div className="panel">
        <h2>{edit ? `${edit.card_name ?? "법인카드"} 수정` : "새 법인카드"}</h2>
        <ActionForm data-item={edit ? `card:${edit.num}` : undefined} ver={edit ? verOf(edit, CARD_MASTER_VER) : undefined} action={saveCard} className="form">
          <input type="hidden" name="num" value={edit?.num ?? ""} />
          <input type="hidden" name="back" value={back} />
          {!edit && <Once />}
          <FirstFocus key={edit?.num ?? "new"} />
          <label className="label" htmlFor="cm-name"><FieldName req>카드명</FieldName></label><input id="cm-name" name="card_name" defaultValue={edit?.card_name ?? ""} required maxLength={45} />
          <label className="label" htmlFor="cm-num"><FieldName req>카드번호(뒤 4자리)</FieldName></label>
          <span>
            <input id="cm-num" name="card_num" defaultValue={edit?.card_num ?? ""} required maxLength={45} inputMode="numeric" placeholder="숫자 4자리" />
            {edit && <small className="muted"> 번호를 바꾸면 이 카드로 등록된 사용 내역도 새 번호로 함께 바뀝니다(관리팀·대표 승인이 끝난 프로젝트의 내역은 예전 번호 그대로).</small>}
          </span>
          <div className="full inline">
            <button className="btn primary" type="submit">{edit ? "저장" : "등록"}</button>
            <a className="btn" href={back}>취소</a>
          </div>
        </ActionForm>
      </div>}
      <div className="tbl-wrap m-cards">
        <table>
          <SortHead ctx={sc}><tr><th>번호</th><SortTh k="name" ctx={sc} className="l">카드명</SortTh><SortTh k="num" ctx={sc}>카드번호</SortTh><SortTh k="stopped" ctx={sc}>상태</SortTh><th className="l">관리</th></tr></SortHead>
          <tbody>
            {list.map((c, i) => (
              <tr key={c.num}>
                <td className="m-no" data-l="번호">{i + 1}</td><td className="l m-title">{c.card_name}</td><td className="k" data-l="카드번호">{c.card_num}</td>
                <td className="m-date">{c.stopped ? <span className="muted">사용 중지</span> : "사용 중"}</td>
                <td className="row-actions m-acts">
                  <a className="btn mini" href={"/cards/master" + qs({ ...keep, edit: c.num })} aria-label={`${c.card_name ?? ""} 수정`}>수정</a>
                  <ActionForm action={toggleCard}>
                    <input type="hidden" name="num" value={c.num} />
                    <input type="hidden" name="back" value={backOf(c.num)} />
                    <input type="hidden" name="stop" value={c.stopped ? "0" : "1"} />
                    {c.stopped
                      ? <button className="btn mini" type="submit" aria-label={`${c.card_name ?? ""} 다시 사용`}>다시 사용</button>
                      : <ConfirmButton className="btn mini" ariaLabel={`${c.card_name ?? ""} 사용 중지`} message={`「${c.card_name ?? ""}」 카드를 사용 중지하시겠습니까?\n사용 내역은 그대로 유지되고, 사용 등록 화면의 카드 선택에서만 제외됩니다.`}>사용 중지</ConfirmButton>}
                  </ActionForm>
                  <ActionForm data-drops={`card:${c.num}`} ver={verOf(c, CARD_MASTER_VER)} action={removeCard}>
                    <input type="hidden" name="num" value={c.num} />
                    <input type="hidden" name="back" value={backOf(c.num, true)} />
                    <DelButton message={`「${c.card_name ?? ""}」 카드를 삭제하시겠습니까?`} what={c.card_name ?? "카드"} off={used.has(c.num)} />
                  </ActionForm>
                </td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan={5} className="c muted m-full">등록된 법인카드가 없습니다.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
