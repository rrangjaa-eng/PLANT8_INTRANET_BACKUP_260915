import { ListCols } from "@/components/ListCols";
import { FieldName } from "@/components/FieldName";
import { cases } from "@/lib/money";
import { orDash } from "@/components/Dash";
import { requireUser } from "@/lib/session";
import { CLIENT_SORT, CLIENT_VER, clientNames, clientProjectCounts, clientRenamePreview, listClients, getClient } from "@/lib/repo/masters";
import { reserveClients } from "@/lib/repo/reserve";
import { verOf } from "@/lib/action";
import { SortHead, SortTh, type SortCtx } from "@/components/SortTh";
import { parseSort, sortParams } from "@/lib/sort";

import { idOf, qs, rowBack, sp } from "@/lib/form";
import { Once } from "@/components/Once";
import { Flash } from "@/components/Flash";
import { removeClient, saveClient } from "./actions";
import { DelButton } from "@/components/DelButton";
import { SimilarNameInput } from "@/components/SimilarNameInput";
import { projectScope } from "@/lib/repo/projects";
import { canName, EmptyActs } from "@/components/EmptyList";
import { ActionForm } from "@/components/ActionForm";
import { FirstFocus } from "@/components/FirstFocus";

const CLIENT_NAME_MAX = 45;

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "클라이언트 등록" };

export default async function ClientsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // 화면 틀(layout)의 로그인 확인만 믿으면 안 된다: 틀과 화면이 따로 그려져, 로그인하지 않은 요청에도 목록(계좌번호 포함)이 응답에 실려 나간다
  const me = await requireUser();
  const q = sp(await searchParams);
  const sort = parseSort(q, CLIENT_SORT);
  const list = await listClients(q.q ?? "", sort, projectScope(me));
  const [inProjects, inReserve] = await Promise.all([clientProjectCounts(list.map((c) => c.partner_id)), reserveClients()]);
  const keep = { q: q.q, ...sortParams(sort) };
  const back = "/clients" + qs(keep);
  const sc: SortCtx = { base: "/clients", params: { q: q.q }, sort };
  const edit = idOf(q.edit) ? await getClient(idOf(q.edit)) : undefined;
  const showForm = !!edit || !!q.new; // 0건일 때의 「등록」은 new 에 찾던 이름을 담아 연다(업체 등록과 같다)
  const backOf = rowBack("/clients", keep, edit?.num, showForm);
  const [names, rename] = await Promise.all([showForm ? clientNames() : [], edit ? clientRenamePreview(edit) : undefined]);
  return (
    <div className="m-page">
      <div className="head">
        <h1>클라이언트 등록</h1>
        {!showForm && <a className="btn primary" href={"/clients" + qs({ ...keep, new: 1 })}>클라이언트 등록</a>}
      </div>
      <Flash q={q} />
      {showForm && <div className="panel">
        <h2>{edit ? "클라이언트 수정" : "새 클라이언트"}</h2>
        <ActionForm data-keep={edit ? undefined : `client-new:${q.new ?? ""}`} data-item={edit ? `client:${edit.num}` : undefined} ver={edit ? verOf(edit, CLIENT_VER) : undefined} action={saveClient} className="form-grid">
          <input type="hidden" name="num" value={edit?.num ?? ""} />
          <input type="hidden" name="back" value={back} />
          {!edit && <Once />}
          <FirstFocus key={edit?.num ?? "new"} />
          <fieldset className="fields">
            <SimilarNameInput label="클라이언트명" name="partner_name" defaultValue={edit?.partner_name ?? ""} prefill={!edit && q.new !== "1" && (q.new ?? "").length <= CLIENT_NAME_MAX ? q.new : undefined} maxLength={CLIENT_NAME_MAX} what="클라이언트" unique
              others={names.filter((n) => n.num !== edit?.num).map((n) => ({ num: n.num, name: n.name, note: n.code ? `코드 ${n.code}` : "코드 없음" }))} />
            <label><FieldName req>코드</FieldName><input name="partner_id" defaultValue={edit?.partner_id ?? ""} required maxLength={45} />
              <small className="muted">영문 약칭으로, 다른 클라이언트와 겹치지 않게 입력합니다. 예: ABC_KOREA</small></label>
            {rename && <small className="muted wide">{rename.shared
              ? "같은 코드를 사용하는 다른 클라이언트가 있어, 여기서 이름이나 코드를 바꿔도 프로젝트에 입력된 것은 바뀌지 않습니다."
              : rename.open + rename.locked
                ? `이 클라이언트의 프로젝트는 ${rename.open + rename.locked}건입니다.${rename.open ? ` 이름을 바꾸면 ${rename.locked ? `관리팀·대표 승인이 끝나지 않은 ${rename.open}건은` : "모두"} 새 이름으로 맞춥니다.` : ""}${rename.locked ? ` 승인이 끝난 ${rename.locked}건은 기존 이름을 유지합니다.` : ""} 코드를 바꾸면 ${rename.open + rename.locked}건 모두 새 코드로 바뀝니다.`
                : "이 클라이언트로 등록된 프로젝트가 없습니다."}</small>}
          </fieldset>
          <div className="actions">
            <button className="btn primary" type="submit">{edit ? "저장" : "등록"}</button>
            <a className="btn" href={back}>취소</a>
          </div>
        </ActionForm>
      </div>}
      <form className="filters one" method="get">
        <label>검색<input name="q" defaultValue={q.q ?? ""} placeholder="이름 또는 코드" maxLength={45} /></label>
        {sort && <><input type="hidden" name="sort" value={sort.key} /><input type="hidden" name="dir" value={sort.dir} /></>}
        <button className="btn" type="submit">검색</button>
        {q.q && <a className="btn" href={"/clients" + qs(sortParams(sort))}>전체 보기</a>}
        <span className="f-count"><b>{cases(list.length)}</b></span>
      </form>
      <p className="muted f-count-m">{cases(list.length)}</p>
      <div className="tbl-wrap m-cards">
        <table className="cols-clients">
          <ListCols of="clients" />
          <SortHead ctx={sc}><tr><SortTh k="name" ctx={sc} className="l">클라이언트명</SortTh><SortTh k="code" ctx={sc}>코드</SortTh><SortTh k="projects" ctx={sc} className="c">프로젝트</SortTh><th className="l">관리</th></tr></SortHead>
          <tbody>
            {list.map((c) => (
              <tr key={c.num}>
                <td className="l m-title">{c.partner_name}</td>
                <td data-l="코드">{c.partner_id}</td>
                <td className="c k" data-l="프로젝트">{Number(c.projects) ? <a href={"/projects" + qs({ client_id: c.partner_id ?? "", gyear: "all" })} aria-label={`${c.partner_name ?? ""} 프로젝트 ${c.projects}건 보기`}>{cases(c.projects)}</a> : orDash("")}</td>
                <td className="row-actions m-acts">
                  <a className="btn mini" href={"/clients" + qs({ ...keep, edit: c.num })} aria-label={`${c.partner_name ?? ""} 수정`}>수정</a>
                  <ActionForm data-drops={`client:${c.num}`} ver={verOf(c, CLIENT_VER)} action={removeClient}>
                    <input type="hidden" name="num" value={c.num} />
                    <input type="hidden" name="back" value={backOf(c.num, true)} />
                    <DelButton message={`「${c.partner_name ?? ""}」 클라이언트를 삭제하시겠습니까?`} what={c.partner_name ?? "클라이언트"} off={inProjects.has(c.num) || inReserve.has(c.num)} />
                  </ActionForm>
                </td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan={4} className="c muted m-full">{q.q
              ? <EmptyActs text={`「${q.q}」에 맞는 클라이언트가 없습니다.`} acts={[canName(q.q, CLIENT_NAME_MAX) && !showForm && [`「${q.q}」 등록`, "/clients" + qs({ ...keep, new: q.q })]]} />
              : "등록된 클라이언트가 없습니다."}</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
