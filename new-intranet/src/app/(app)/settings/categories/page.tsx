import Link from "next/link";
import { requireAdminTeam } from "@/lib/session";
import { idOf, sp } from "@/lib/form";
import { CATE1_ETC, CATE2_ETC, categoryUsage, listCate1, listCate2 } from "@/lib/repo/masters";
import { Flash } from "@/components/Flash";
import { Once } from "@/components/Once";
import { ConfirmButton } from "@/components/Confirm";
import { addCate1, addCate2, removeCate1, removeCate2, renameCate1Action, saveCate2 } from "./actions";
import { josa } from "@/lib/josa";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게, U-19) */
export const metadata = { title: "비용 분류 관리" };

export default async function CategoriesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdminTeam();
  const q = sp(await searchParams);
  const [c1s, c2s, usage] = await Promise.all([listCate1(), listCate2(), categoryUsage()]);
  const sel = c1s.find((c) => c.cate_num === idOf(q.c1));
  const subsOf = (n: number) => c2s.filter((x) => Number(x.CATE_NUM) === n);
  const subs = sel ? subsOf(sel.cate_num) : [];
  const fixed = sel?.cate_num === CATE1_ETC;
  const nextAlign = subs.reduce((m, x) => Math.max(m, x.NUM === CATE2_ETC ? 0 : Number(x.SUBCATE_ALIGN ?? 0)), 0) + 1;
  // 같은 이름이 두 번 들어 있는 소분류 (옛 자료에 그대로 들어 있던 것)
  const twice = new Set(subs.filter((x, i) => subs.findIndex((y) => y.SUBCATE_TIT === x.SUBCATE_TIT) !== i).map((x) => x.SUBCATE_TIT));
  return (
    <>
      <div className="head">
        <h1>비용 분류 관리</h1>
        <Link className="btn" href="/settings">시스템 설정으로</Link>
      </div>
      <Flash q={q} />
      <p className="muted">
        견적 줄과 법인카드 내역에서 고르는 대분류·소분류입니다.
        이름을 바꿔도 이미 적은 줄의 이름은 그대로 두고, 쓰이고 있는 분류는 지울 수 없습니다.
      </p>
      <div className="panel">
        <form action={addCate1} className="filters">
          <Once />
          <label>새 대분류 이름<input name="title" required maxLength={45} /></label>
          <button className="btn primary" type="submit">대분류 추가</button>
        </form>
      </div>
      <div className="tbl-wrap">
        <table>
          <thead><tr><th>번호</th><th>대분류</th><th>소분류</th><th>쓰인 줄</th><th>관리</th></tr></thead>
          <tbody>
            {c1s.map((c) => (
              <tr key={c.cate_num} style={sel?.cate_num === c.cate_num ? { background: "#fffbe6" } : undefined}>
                <td className="c">{c.cate_num}</td>
                <td>{c.cate_title}{c.cate_num === CATE1_ETC && <small className="muted"> (고정: 직접 적는 칸)</small>}</td>
                <td className="c">{subsOf(c.cate_num).length}개</td>
                <td className="c">{usage.c1.get(c.cate_num) ?? 0}건</td>
                <td className="row-actions">
                  <Link className="btn small" href={`/settings/categories?c1=${c.cate_num}#detail`}>소분류 보기·수정</Link>
                  {c.cate_num !== CATE1_ETC && (
                    <form action={removeCate1}>
                      <input type="hidden" name="num" value={c.cate_num} />
                      <ConfirmButton message={`대분류 「${c.cate_title}」${josa(String(c.cate_title), "을를")} 지우시겠습니까?`} className="btn small danger">삭제</ConfirmButton>
                    </form>
                  )}
                </td>
              </tr>
            ))}
            {!c1s.length && <tr><td colSpan={5} className="c muted">등록된 대분류가 없습니다.</td></tr>}
          </tbody>
        </table>
      </div>

      {sel && (
        <div className="panel" id="detail" style={{ marginTop: 12, scrollMarginTop: 8 }}>
          <h2>「{sel.cate_title}」 소분류</h2>
          {fixed ? (
            <p className="muted">「기타」는 견적 줄에서 분류 이름을 직접 적게 하는 고정 분류라 바꿀 수 없습니다.</p>
          ) : (
            <>
              <form action={renameCate1Action} className="filters">
                <input type="hidden" name="num" value={sel.cate_num} />
                <label>대분류 이름<input name="title" defaultValue={sel.cate_title} required maxLength={45} style={{ minWidth: 260 }} /></label>
                <button className="btn" type="submit">이름 바꾸기</button>
              </form>
              <form action={addCate2} className="filters" style={{ marginTop: 8 }}>
                <Once />
                <input type="hidden" name="c1" value={sel.cate_num} />
                <label>새 소분류 이름<input name="title" required maxLength={45} style={{ minWidth: 260 }} /></label>
                <label>순서<input name="align" type="number" min={0} max={9999} defaultValue={nextAlign} style={{ width: 80 }} /></label>
                <button className="btn primary" type="submit">소분류 추가</button>
              </form>
              {twice.size > 0 && (
                <p className="muted">
                  같은 이름이 두 번 들어 있는 소분류가 있습니다({[...twice].join(", ")}). 옛 자료에 그대로 있던 것으로, 쓰인 줄이 0건인 쪽은 지워도 됩니다.
                </p>
              )}
            </>
          )}
          <div className="tbl-wrap" style={{ marginTop: 8 }}>
            <table>
              <thead><tr><th>번호</th><th>소분류 이름</th><th>순서</th><th>쓰인 줄</th><th>관리</th></tr></thead>
              <tbody>
                {subs.map((x) => {
                  const lock = fixed || x.NUM === CATE2_ETC;
                  const fid = `c2-${x.NUM}`;
                  return (
                    <tr key={x.NUM}>
                      <td className="c">{x.NUM}</td>
                      <td>{lock ? x.SUBCATE_TIT : <input form={fid} name="title" defaultValue={x.SUBCATE_TIT} required maxLength={45} aria-label="소분류 이름" style={{ width: "100%", minWidth: 200 }} />}</td>
                      <td className="c">{lock ? x.SUBCATE_ALIGN : <input form={fid} name="align" type="number" min={0} max={9999} defaultValue={x.SUBCATE_ALIGN ?? 0} aria-label="순서" style={{ width: 80 }} />}</td>
                      <td className="c">{usage.c2.get(x.NUM) ?? 0}건</td>
                      <td className="row-actions">
                        {lock ? <span className="muted">고정</span> : (
                          <>
                            <form id={fid} action={saveCate2}>
                              <input type="hidden" name="num" value={x.NUM} />
                              <button className="btn small" type="submit" aria-label={`소분류 ${x.SUBCATE_TIT} 저장`}>저장</button>
                            </form>
                            <form action={removeCate2}>
                              <input type="hidden" name="num" value={x.NUM} />
                              <ConfirmButton message={`소분류 「${x.SUBCATE_TIT}」${josa(String(x.SUBCATE_TIT), "을를")} 지우시겠습니까?`} className="btn small danger">삭제</ConfirmButton>
                            </form>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {!subs.length && <tr><td colSpan={5} className="c muted">소분류가 없습니다. 위에서 추가해 주세요.</td></tr>}
              </tbody>
            </table>
          </div>
          <p className="muted" style={{ marginBottom: 0 }}>순서는 고르는 칸에 나오는 차례입니다(작은 수가 먼저).</p>
        </div>
      )}
    </>
  );
}
