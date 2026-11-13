import { getCard, listCards } from "@/lib/repo/masters";
import { requireMgmt } from "@/lib/session";
import { sp } from "@/lib/form";
import { Flash } from "@/components/Flash";
import { ConfirmButton } from "@/components/Confirm";
import { removeCard, saveCard } from "./actions";

export default async function CardMasterPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireMgmt();
  const q = sp(await searchParams);
  const list = await listCards();
  const edit = q.edit ? await getCard(Number(q.edit)) : undefined;
  return (
    <>
      <div className="head"><h1>보유 법인카드</h1></div>
      <Flash q={q} />
      <div className="panel">
        <form action={saveCard} className="filters">
          <input type="hidden" name="num" value={edit?.num ?? ""} />
          <label>카드명<input name="card_name" defaultValue={edit?.card_name ?? ""} required maxLength={45} /></label>
          <label>카드번호(뒤 4자리)<input name="card_num" defaultValue={edit?.card_num ?? ""} required maxLength={45} /></label>
          <button className="btn primary" type="submit">{edit ? "수정" : "등록"}</button>
          {edit && <a className="btn" href="/cards/master">취소</a>}
        </form>
      </div>
      <div className="tbl-wrap">
        <table>
          <thead><tr><th>번호</th><th>카드명</th><th>카드번호</th><th>관리</th></tr></thead>
          <tbody>
            {list.map((c, i) => (
              <tr key={c.num}>
                <td>{i + 1}</td><td>{c.card_name}</td><td>{c.card_num}</td>
                <td className="row-actions">
                  <a className="btn small" href={`/cards/master?edit=${c.num}`}>수정</a>
                  <form action={removeCard}>
                    <input type="hidden" name="num" value={c.num} />
                    <ConfirmButton message="삭제하시겠습니까?" className="btn small danger">삭제</ConfirmButton>
                  </form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
