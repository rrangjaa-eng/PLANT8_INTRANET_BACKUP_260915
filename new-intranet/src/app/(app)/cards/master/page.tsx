import { CARD_MASTER_SORT, getCard, listCards } from "@/lib/repo/masters";
import { SortTh, type SortCtx } from "@/components/SortTh";
import { parseSort, sortParams } from "@/lib/sort";

import { requireMgmt } from "@/lib/session";
import { idOf, qs, sp } from "@/lib/form";
import { Once } from "@/components/Once";
import { Flash } from "@/components/Flash";
import { removeCard, saveCard } from "./actions";
import { DelButton } from "@/components/DelButton";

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
        <form action={saveCard} className="filters">
          <input type="hidden" name="num" value={edit?.num ?? ""} />
          <input type="hidden" name="back" value={back} />
          {!edit && <Once />}
          <label>카드명<input name="card_name" defaultValue={edit?.card_name ?? ""} required maxLength={45} /></label>
          <label>카드번호(뒤 4자리)<input name="card_num" defaultValue={edit?.card_num ?? ""} required maxLength={45} /></label>
          {edit && <small className="muted">번호를 바꾸면 이 카드로 등록된 사용 내역도 새 번호로 함께 바뀝니다.</small>}
          <button className="btn primary" type="submit">{edit ? "수정" : "등록"}</button>
          {edit && <a className="btn" href={back}>취소</a>}
        </form>
      </div>
      <div className="tbl-wrap">
        <table>
          <thead><tr><th>번호</th><SortTh k="name" ctx={sc}>카드명</SortTh><SortTh k="num" ctx={sc}>카드번호</SortTh><th>관리</th></tr></thead>
          <tbody>
            {list.map((c, i) => (
              <tr key={c.num}>
                <td>{i + 1}</td><td>{c.card_name}</td><td>{c.card_num}</td>
                <td className="row-actions">
                  <a className="btn mini" href={"/cards/master" + qs({ ...keep, edit: c.num })}>수정</a>
                  <form action={removeCard}>
                    <input type="hidden" name="num" value={c.num} />
                    <input type="hidden" name="back" value={back} />
                    <DelButton message={`「${c.card_name ?? ""}」 카드를 삭제하시겠습니까?`} />
                  </form>
                </td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan={4} className="c muted">등록된 법인카드가 없습니다.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
