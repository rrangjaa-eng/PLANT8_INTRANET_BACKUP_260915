import { countPartners, getPartner, listPartners } from "@/lib/repo/masters";
import { sp } from "@/lib/form";
import { Flash } from "@/components/Flash";
import { Pager } from "@/components/Pager";
import { ConfirmButton } from "@/components/Confirm";
import { removePartner, savePartner } from "./actions";

const PER = 30;

export default async function PartnersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = sp(await searchParams);
  const page = Math.max(1, Number(q.page) || 1);
  const [list, total] = await Promise.all([listPartners(q.q ?? "", (page - 1) * PER, PER), countPartners(q.q ?? "")]);
  const edit = q.edit ? await getPartner(Number(q.edit)) : undefined;
  return (
    <>
      <div className="head"><h1>업체 등록</h1><span className="muted">{total.toLocaleString()}곳</span></div>
      <Flash q={q} />
      <div className="panel">
        <h2>{edit ? "업체 수정" : "새 업체"}</h2>
        <p className="muted" style={{ margin: "0 0 8px" }}>지급요청서의 예금주·연락처·계좌는 여기 등록한 값에서 자동으로 채워집니다. 견적 줄의 업체명과 똑같이 적어 주세요.</p>
        <form action={savePartner} className="filters">
          <input type="hidden" name="num" value={edit?.num ?? ""} />
          <label>업체명<input name="company" defaultValue={edit?.company ?? ""} required maxLength={100} /></label>
          <label>예금주·담당자<input name="contact_name" defaultValue={edit?.contact_name ?? ""} maxLength={100} /></label>
          <label>전화<input name="contact_phone" defaultValue={edit?.contact_phone ?? ""} maxLength={100} /></label>
          <label>휴대폰<input name="contact_hphone" defaultValue={edit?.contact_hphone ?? ""} maxLength={100} /></label>
          <label>계좌번호<input name="account_number" defaultValue={edit?.account_number ?? ""} maxLength={100} size={30} /></label>
          <button className="btn primary" type="submit">저장</button>
          {edit && <a className="btn" href="/partners">취소</a>}
        </form>
      </div>
      <form className="filters" method="get">
        <label>찾기<input name="q" defaultValue={q.q ?? ""} placeholder="업체명" /></label>
        <button className="btn" type="submit">검색</button>
      </form>
      <div className="tbl-wrap">
        <table>
          <thead><tr><th>번호</th><th>업체명</th><th>예금주·담당자</th><th>전화</th><th>휴대폰</th><th>계좌번호</th><th>관리</th></tr></thead>
          <tbody>
            {list.map((p, i) => (
              <tr key={p.num}>
                <td>{total - (page - 1) * PER - i}</td>
                <td>{p.company}</td>
                <td>{p.contact_name}</td>
                <td>{p.contact_phone}</td>
                <td>{p.contact_hphone}</td>
                <td>{p.account_number}</td>
                <td className="row-actions">
                  <a className="btn small" href={`/partners?edit=${p.num}`}>수정</a>
                  <form action={removePartner}>
                    <input type="hidden" name="num" value={p.num} />
                    <ConfirmButton message="삭제하시겠습니까?" className="btn small danger">삭제</ConfirmButton>
                  </form>
                </td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan={7} className="c muted">등록된 업체가 없습니다.</td></tr>}
          </tbody>
        </table>
      </div>
      <Pager base="/partners" page={page} total={total} per={PER} params={{ q: q.q ?? "" }} />
    </>
  );
}
