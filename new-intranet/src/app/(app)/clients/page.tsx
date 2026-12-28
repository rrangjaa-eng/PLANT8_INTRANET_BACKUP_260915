import { requireUser } from "@/lib/session";
import { CLIENT_SORT, CLIENT_VER, listClients, getClient } from "@/lib/repo/masters";
import { verOf } from "@/lib/action";
import { SortTh, type SortCtx } from "@/components/SortTh";
import { parseSort, sortParams } from "@/lib/sort";

import { idOf, qs, sp } from "@/lib/form";
import { Once } from "@/components/Once";
import { Flash } from "@/components/Flash";
import { removeClient, saveClient } from "./actions";
import { DelButton } from "@/components/DelButton";
import { ActionForm } from "@/components/ActionForm";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "클라이언트 등록" };

export default async function ClientsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // 화면 틀(layout)의 로그인 확인만 믿으면 안 된다: 틀과 화면이 따로 그려져, 로그인하지 않은 요청에도 목록(계좌번호 포함)이 응답에 실려 나간다
  await requireUser();
  const q = sp(await searchParams);
  const sort = parseSort(q, CLIENT_SORT);
  const list = await listClients(q.q ?? "", sort);
  const keep = { q: q.q, ...sortParams(sort) };
  const back = "/clients" + qs(keep);
  const sc: SortCtx = { base: "/clients", params: { q: q.q }, sort };
  const edit = idOf(q.edit) ? await getClient(idOf(q.edit)) : undefined;
  return (
    <>
      <div className="head"><h1>클라이언트 등록</h1></div>
      <Flash q={q} />
      <div className="panel">
        <h2>{edit ? "클라이언트 수정" : "새 클라이언트"}</h2>
        <ActionForm action={saveClient} className="form-grid">
          <input type="hidden" name="num" value={edit?.num ?? ""} />
          <input type="hidden" name="back" value={back} />
          {edit ? <input type="hidden" name="_ver" value={verOf(edit, CLIENT_VER)} /> : <Once />}
          <fieldset className="fields">
            <label className="span2">클라이언트명<input name="partner_name" defaultValue={edit?.partner_name ?? ""} readOnly={!!edit} required maxLength={45} /></label>
            <label>코드<input name="partner_id" defaultValue={edit?.partner_id ?? ""} required maxLength={45} /></label>
            {edit && <small className="muted wide">코드를 바꾸면 이 클라이언트로 등록된 프로젝트도 새 코드로 함께 바뀝니다.</small>}
          </fieldset>
          <div className="actions">
            <button className="btn primary" type="submit">저장</button>
            {edit && <a className="btn" href={back}>취소</a>}
          </div>
        </ActionForm>
      </div>
      <form className="filters one" method="get">
        <label>찾기<input name="q" defaultValue={q.q ?? ""} placeholder="이름 또는 코드" maxLength={45} /></label>
        {sort && <><input type="hidden" name="sort" value={sort.key} /><input type="hidden" name="dir" value={sort.dir} /></>}
        <button className="btn" type="submit">검색</button>
        {q.q && <a className="btn" href={"/clients" + qs(sortParams(sort))}>전체 보기</a>}
        <span className="f-count"><b>{list.length.toLocaleString()}건</b></span>
      </form>
      <p className="muted f-count-m">{list.length.toLocaleString()}건</p>
      <div className="tbl-wrap">
        <table>
          <thead><tr><th>번호</th><SortTh k="name" ctx={sc}>클라이언트명</SortTh><SortTh k="code" ctx={sc}>코드</SortTh><SortTh k="projects" ctx={sc} className="c">프로젝트</SortTh><th>관리</th></tr></thead>
          <tbody>
            {list.map((c, i) => (
              <tr key={c.num}>
                <td>{list.length - i}</td>
                <td>{c.partner_name}</td>
                <td>{c.partner_id}</td>
                <td className="c">{c.projects}</td>
                <td className="row-actions">
                  <a className="btn mini" href={"/clients" + qs({ ...keep, edit: c.num })} aria-label={`${c.partner_name ?? ""} 수정`}>수정</a>
                  <ActionForm action={removeClient}>
                    <input type="hidden" name="_ver" value={verOf(c, CLIENT_VER)} />
                    <input type="hidden" name="num" value={c.num} />
                    <input type="hidden" name="back" value={back} />
                    <DelButton message={`「${c.partner_name ?? ""}」 클라이언트를 삭제하시겠습니까?`} what={c.partner_name ?? "클라이언트"} />
                  </ActionForm>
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
