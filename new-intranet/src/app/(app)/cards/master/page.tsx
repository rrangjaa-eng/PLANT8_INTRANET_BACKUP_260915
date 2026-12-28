import { verOf } from "@/lib/ver";
import { CARD_MASTER_VER, CARD_MASTER_SORT, getCard, listCards } from "@/lib/repo/masters";
import { SortTh, type SortCtx } from "@/components/SortTh";
import { parseSort, sortParams } from "@/lib/sort";

import { requireMgmt } from "@/lib/session";
import { idOf, qs, sp } from "@/lib/form";
import { Once } from "@/components/Once";
import { Flash } from "@/components/Flash";
import { removeCard, saveCard, toggleCard } from "./actions";
import { ConfirmButton } from "@/components/Confirm";
import { DelButton } from "@/components/DelButton";
import { ActionForm } from "@/components/ActionForm";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "보유 법인카드" };

export default async function CardMasterPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireMgmt();
  const q = sp(await searchParams);
  const sort = parseSort(q, CARD_MASTER_SORT);
  const list = await listCards(sort);
  const keep = sortParams(sort);
  const back = "/cards/master" + qs(keep);
  const sc: SortCtx = { base: "/cards/master", params: {}, sort };
  const edit = idOf(q.edit) ? await getCard(idOf(q.edit)) : undefined;
  return (
    <>
      <div className="head"><h1>보유 법인카드</h1></div>
      <Flash q={q} />
      <div className="panel">
        <ActionForm action={saveCard} className="filters">
          <input type="hidden" name="num" value={edit?.num ?? ""} />
          <input type="hidden" name="back" value={back} />
          {!edit && <Once />}
          <label>카드명<input name="card_name" defaultValue={edit?.card_name ?? ""} required maxLength={45} /></label>
          <label>카드번호(뒤 4자리)<input name="card_num" defaultValue={edit?.card_num ?? ""} required maxLength={45} inputMode="numeric" placeholder="숫자 4자리" /></label>
          {edit && <small className="muted">번호를 바꾸면 이 카드로 등록된 사용 내역도 새 번호로 함께 바뀝니다(관리팀·대표 승인이 끝난 프로젝트의 내역은 예전 번호 그대로).</small>}
          <button className="btn primary" type="submit">{edit ? "수정" : "등록"}</button>
          {edit && <a className="btn" href={back}>취소</a>}
        </ActionForm>
      </div>
      <p className="muted">더 쓰지 않는 카드는 「사용 중지」를 누르면 사용 등록 화면의 카드 선택에서 빠집니다. 이미 등록된 사용 내역은 그대로 남고, 「다시 사용」으로 되돌릴 수 있습니다. 사용 내역이 있는 카드는 삭제할 수 없습니다.</p>
      <div className="tbl-wrap">
        <table>
          <thead><tr><th>번호</th><SortTh k="name" ctx={sc}>카드명</SortTh><SortTh k="num" ctx={sc}>카드번호</SortTh><SortTh k="stopped" ctx={sc}>상태</SortTh><th>관리</th></tr></thead>
          <tbody>
            {list.map((c, i) => (
              <tr key={c.num}>
                <td>{i + 1}</td><td>{c.card_name}</td><td>{c.card_num}</td>
                <td>{c.stopped ? <span className="muted">사용 중지</span> : "사용 중"}</td>
                <td className="row-actions">
                  <a className="btn mini" href={"/cards/master" + qs({ ...keep, edit: c.num })} aria-label={`${c.card_name ?? ""} 수정`}>수정</a>
                  <ActionForm action={toggleCard}>
                    <input type="hidden" name="num" value={c.num} />
                    <input type="hidden" name="back" value={back} />
                    <input type="hidden" name="stop" value={c.stopped ? "0" : "1"} />
                    {c.stopped
                      ? <button className="btn mini" type="submit">다시 사용</button>
                      : <ConfirmButton className="btn mini" message={`「${c.card_name ?? ""}」 카드를 사용 중지하시겠습니까?\n사용 내역은 그대로 남고, 사용 등록 화면의 카드 선택에서만 빠집니다.`}>사용 중지</ConfirmButton>}
                  </ActionForm>
                  <ActionForm action={removeCard}>
                    <input type="hidden" name="_ver" value={verOf(c, CARD_MASTER_VER)} />
                    <input type="hidden" name="num" value={c.num} />
                    <input type="hidden" name="back" value={back} />
                    <DelButton message={`「${c.card_name ?? ""}」 카드를 삭제하시겠습니까?`} what={c.card_name ?? "카드"} />
                  </ActionForm>
                </td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan={5} className="c muted">등록된 법인카드가 없습니다.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
