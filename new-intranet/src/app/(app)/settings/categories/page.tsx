import { verOf } from "@/lib/ver";
import { FieldName } from "@/components/FieldName";
import Link from "next/link";
import { requireAdminTeam } from "@/lib/session";
import { idOf, sp } from "@/lib/form";
import { CATE1_VER, CATE2_VER, categoryUsage, listCate1, listCate2 } from "@/lib/repo/masters";
import { isFixedCate1, isFixedCate2 } from "@/lib/cateRules";
import { Flash } from "@/components/Flash";
import { Once } from "@/components/Once";
import { ConfirmButton } from "@/components/Confirm";
import { DelButton } from "@/components/DelButton";
import { addCate1, addCate2, moveCate2Action, removeCate1, removeCate2, renameCate1Action, saveCate2, toggleCate } from "./actions";
import { josa } from "@/lib/josa";
import { ActionForm } from "@/components/ActionForm";
import { FirstFocus } from "@/components/FirstFocus";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "비용 분류 관리" };

export default async function CategoriesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdminTeam();
  const q = sp(await searchParams);
  const [c1s, c2s, usage] = await Promise.all([listCate1(), listCate2(), categoryUsage()]);
  const sel = c1s.find((c) => c.cate_num === idOf(q.c1));
  const subsOf = (n: number) => c2s.filter((x) => Number(x.CATE_NUM) === n);
  const subs = sel ? subsOf(sel.cate_num) : [];
  const fixed = isFixedCate1(sel?.cate_num);
  const order = subs.filter((x) => !isFixedCate2(x.NUM)); // ▲▼ 로 옮기는 것들
  // 같은 이름이 두 번 들어 있는 소분류 (옛 자료에 그대로 들어 있던 것)
  const twice = new Set(subs.filter((x, i) => subs.findIndex((y) => y.SUBCATE_TIT === x.SUBCATE_TIT) !== i).map((x) => x.SUBCATE_TIT));
  return (
    <>
      <div className="head">
        <h1>비용 분류 관리</h1>
        <Link className="btn" href="/settings">시스템 설정으로</Link>
      </div>
      <Flash q={q} />
      <p className="muted">이름을 바꾸면 이미 입력한 항목과 법인카드 내역에도 새 이름으로 표시됩니다(관리팀·대표 승인이 끝난 프로젝트는 그대로).</p>
      <div className="panel">
        <ActionForm action={addCate1} className="form">
          <Once />
          <label className="label" htmlFor="c1-new"><FieldName req>새 대분류 이름</FieldName></label>
          <span className="inline"><input id="c1-new" name="title" required maxLength={45} /> <button className="btn primary" type="submit">대분류 등록</button></span>
        </ActionForm>
      </div>
      <div className="tbl-wrap">
        <table>
          <thead><tr><th>번호</th><th className="l">대분류</th><th>소분류</th><th>사용 항목</th><th>상태</th><th className="l">관리</th></tr></thead>
          <tbody>
            {c1s.map((c) => (
              <tr key={c.cate_num} className={sel?.cate_num === c.cate_num ? "picked" : undefined}>
                <td className="c">{c.cate_num}</td>
                <td className="l">{c.cate_title}{isFixedCate1(c.cate_num) && <small className="muted"> (고정: 직접 입력하는 칸)</small>}</td>
                <td className="c">{subsOf(c.cate_num).length}개</td>
                <td className="c">{usage.c1.get(c.cate_num) ?? 0}건</td>
                <td className="c nowrap">{c.stopped ? <span className="muted">사용 중지</span> : "사용 중"}</td>
                <td className="row-actions">
                  <Link className="btn small" href={`/settings/categories?c1=${c.cate_num}#detail`}>소분류 보기·수정</Link>
                  {!isFixedCate1(c.cate_num) && (
                    <ActionForm action={toggleCate}>
                      <input type="hidden" name="level" value="1" />
                      <input type="hidden" name="num" value={c.cate_num} />
                      <input type="hidden" name="stop" value={c.stopped ? "0" : "1"} />
                      {c.stopped
                        ? <button className="btn small" type="submit" aria-label={`대분류 ${c.cate_title} 다시 사용`}>다시 사용</button>
                        : <ConfirmButton className="btn small" message={`대분류 「${c.cate_title}」${josa(String(c.cate_title), "을를")} 사용 중지하시겠습니까?\n이미 입력한 항목은 그대로 유지되고, 이 대분류와 그 아래 소분류가 선택 목록에서 제외됩니다.`}>사용 중지</ConfirmButton>}
                    </ActionForm>
                  )}
                  {!isFixedCate1(c.cate_num) && (
                    <ActionForm data-drops={`cate1:${c.cate_num}`} ver={verOf(c, CATE1_VER)} action={removeCate1}>
                      <input type="hidden" name="num" value={c.cate_num} />
                      <DelButton message={`대분류 「${c.cate_title}」${josa(String(c.cate_title), "을를")} 삭제하시겠습니까?`} what={`대분류 ${c.cate_title}`} off={subsOf(c.cate_num).length > 0 || !!usage.c1.get(c.cate_num)} />
                    </ActionForm>
                  )}
                </td>
              </tr>
            ))}
            {!c1s.length && <tr><td colSpan={6} className="c muted">등록된 대분류가 없습니다.</td></tr>}
          </tbody>
        </table>
      </div>

      {sel && (
        <div className="panel mt12 anchor" id="detail">
          <h2>「{sel.cate_title}」 소분류</h2>
          {!!sel.stopped && <p className="muted">이 대분류는 사용 중지되어 있어, 아래 소분류도 모두 선택 목록에 표시되지 않습니다.</p>}
          {fixed ? (
            <p className="muted">「기타」는 견적 항목에서 분류 이름을 직접 입력하게 하는 고정 분류라 바꿀 수 없습니다.</p>
          ) : (
            <>
              <ActionForm data-item={`cate1:${sel.cate_num}`} ver={verOf(sel, CATE1_VER)} action={renameCate1Action} className="form">
                <input type="hidden" name="num" value={sel.cate_num} />
                <label className="label" htmlFor="c1-name"><FieldName req>대분류 이름</FieldName></label>
                <span className="inline"><input id="c1-name" name="title" defaultValue={sel.cate_title} required maxLength={45} className="minw260" /> <button className="btn" type="submit">이름 바꾸기</button></span>
              </ActionForm>
              <ActionForm data-item={`cate1:${sel.cate_num}`} action={addCate2} className="form mt8">
                <Once />
                {q.at === "new" && <FirstFocus key={subs.length} />}
                <input type="hidden" name="c1" value={sel.cate_num} />
                <label className="label" htmlFor="c2-new"><FieldName req>새 소분류 이름</FieldName></label>
                <span className="inline"><input id="c2-new" name="title" required maxLength={45} className="minw260" /> <button className="btn primary" type="submit">소분류 등록</button></span>
              </ActionForm>
              {twice.size > 0 && (
                <p className="muted">
                  이름이 중복된 소분류가 있습니다({[...twice].join(", ")}). 예전 자료에 있던 것으로, 사용 항목이 0건인 쪽은 삭제해도 됩니다.
                </p>
              )}
            </>
          )}
          <div className="tbl-wrap mt8">
            <table>
              <thead><tr><th>번호</th><th className="l"><FieldName req={!fixed}>소분류 이름</FieldName></th><th>순서</th><th>사용 항목</th><th>상태</th><th className="l">관리</th></tr></thead>
              <tbody>
                {subs.map((x) => {
                  const lock = fixed || isFixedCate2(x.NUM);
                  const fid = `c2-${x.NUM}`, i = order.indexOf(x);
                  return (
                    // 이름 칸은 폼(c2-번호) 바깥에 있어 ActionForm 의 ver 로는 다시 서지 않는다. 줄을 지문으로 새로 그린다(동시-12)
                    <tr key={`${x.NUM}-${verOf(x, CATE2_VER)}`}>
                      <td className="c">{x.NUM}</td>
                      <td className="l">{lock ? x.SUBCATE_TIT : <input form={fid} name="title" defaultValue={x.SUBCATE_TIT} required maxLength={45} aria-label={`소분류 ${x.SUBCATE_TIT} 이름`} className="cate2-name" />}</td>
                      <td className="c nowrap">
                        {!lock && (
                          <ActionForm action={moveCate2Action}>
                            <input type="hidden" name="num" value={x.NUM} />
                            <button className="btn small" type="submit" name="up" value={order[i - 1]?.NUM} disabled={i === 0} aria-label={`소분류 ${x.SUBCATE_TIT} 위로`}>▲</button>{" "}
                            <button className="btn small" type="submit" name="down" value={order[i + 1]?.NUM} disabled={i === order.length - 1} aria-label={`소분류 ${x.SUBCATE_TIT} 아래로`}>▼</button>
                          </ActionForm>
                        )}
                      </td>
                      <td className="c">{usage.c2.get(x.NUM) ?? 0}건</td>
                      <td className="c nowrap">{x.stopped ? <span className="muted">사용 중지</span> : sel.stopped ? <span className="muted">사용 중지(대분류)</span> : "사용 중"}</td>
                      <td className="row-actions">
                        {lock ? <span className="muted">고정</span> : (
                          <>
                            <ActionForm id={fid} data-item={`cate2:${x.NUM}`} ver={verOf(x, CATE2_VER)} action={saveCate2}>
                              <input type="hidden" name="num" value={x.NUM} />
                              <button className="btn small" type="submit" aria-label={`소분류 ${x.SUBCATE_TIT} 저장`}>저장</button>
                            </ActionForm>
                            <ActionForm action={toggleCate}>
                              <input type="hidden" name="level" value="2" />
                              <input type="hidden" name="num" value={x.NUM} />
                              <input type="hidden" name="stop" value={x.stopped ? "0" : "1"} />
                              {x.stopped
                                ? <button className="btn small" type="submit" aria-label={`소분류 ${x.SUBCATE_TIT} 다시 사용`}>다시 사용</button>
                                : <ConfirmButton className="btn small" message={`소분류 「${x.SUBCATE_TIT}」${josa(String(x.SUBCATE_TIT), "을를")} 사용 중지하시겠습니까?\n이미 입력한 항목은 그대로 유지되고, 선택 목록에서만 제외됩니다.`}>사용 중지</ConfirmButton>}
                            </ActionForm>
                            <ActionForm data-drops={`cate2:${x.NUM}`} ver={verOf(x, CATE2_VER)} action={removeCate2}>
                              <input type="hidden" name="num" value={x.NUM} />
                              <DelButton message={`소분류 「${x.SUBCATE_TIT}」${josa(String(x.SUBCATE_TIT), "을를")} 삭제하시겠습니까?`} what={`소분류 ${x.SUBCATE_TIT}`} off={!!usage.c2.get(x.NUM)} />
                            </ActionForm>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {!subs.length && <tr><td colSpan={6} className="c muted">소분류가 없습니다. 위에서 추가해 주세요.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}
