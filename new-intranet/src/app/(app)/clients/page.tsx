import { listClients, getClient } from "@/lib/repo/masters";
import { idOf, sp } from "@/lib/form";
import { Once } from "@/components/Once";
import { Flash } from "@/components/Flash";
import { ConfirmButton } from "@/components/Confirm";
import { removeClient, saveClient } from "./actions";

export default async function ClientsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = sp(await searchParams);
  const list = await listClients(q.q ?? "");
  const edit = idOf(q.edit) ? await getClient(idOf(q.edit)) : undefined;
  return (
    <>
      <div className="head"><h1>클라이언트 등록</h1></div>
      <Flash q={q} />
      <div className="panel">
        <h2>{edit ? "클라이언트 수정" : "새 클라이언트"}</h2>
        <form action={saveClient} className="filters">
          <input type="hidden" name="num" value={edit?.num ?? ""} />
          {!edit && <Once />}
          <label>클라이언트명<input name="partner_name" defaultValue={edit?.partner_name ?? ""} readOnly={!!edit} required maxLength={45} /></label>
          <label>코드(ID)<input name="partner_id" defaultValue={edit?.partner_id ?? ""} required maxLength={45} /></label>
          <button className="btn primary" type="submit">저장</button>
          {edit && <a className="btn" href="/clients">취소</a>}
          {edit && <small className="muted">코드를 바꾸면 이 클라이언트로 등록된 프로젝트도 새 코드로 함께 바뀝니다.</small>}
        </form>
      </div>
      <form className="filters" method="get">
        <label>찾기<input name="q" defaultValue={q.q ?? ""} placeholder="이름 또는 코드" maxLength={45} /></label>
        <button className="btn" type="submit">검색</button>
        {q.q && <a className="btn" href="/clients">전체 보기</a>}
      </form>
      <div className="tbl-wrap">
        <table>
          <thead><tr><th>번호</th><th>클라이언트명</th><th>코드</th><th className="n">프로젝트</th><th>관리</th></tr></thead>
          <tbody>
            {list.map((c, i) => (
              <tr key={c.num}>
                <td>{list.length - i}</td>
                <td>{c.partner_name}</td>
                <td>{c.partner_id}</td>
                <td className="n">{c.projects}</td>
                <td className="row-actions">
                  <a className="btn mini" href={`/clients?edit=${c.num}`}>수정</a>
                  <form action={removeClient}>
                    <input type="hidden" name="num" value={c.num} />
                    <ConfirmButton message={`「${c.partner_name ?? ""}」 클라이언트를 삭제하시겠습니까?`} className="btn mini line-danger">삭제</ConfirmButton>
                  </form>
                </td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan={5} className="c muted">{q.q ? `「${q.q}」에 맞는 클라이언트가 없습니다.` : "등록된 클라이언트가 없습니다."}</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
