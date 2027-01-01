"use client";
import { ClashNote } from "./ClashNote";
import { FieldName } from "@/components/FieldName";
import { GoneOption } from "./GoneOption";
import { inLocked, useKeptValue } from "./keepGroup";
import { rowLabel } from "@/lib/form";
import { CATE1_ETC as ETC1, CATE2_NONE as NONE2, isFreeCate2 } from "@/lib/cateRules";

type C1 = { cate_num: number; cate_title: string };
type C2 = { NUM: number; CATE_NUM: string; SUBCATE_TIT: string };

type Val = { c1: number; t1: string; c2: number; t2: string };
/** 실제로 저장되는 값이 같은가: 직접 적는 이름은 그 칸이 보일 때만 센다 */
const same = (a: Val, b: Val) =>
  a.c1 === b.c1 && (a.c1 === ETC1 ? a.t1.trim() === b.t1.trim() : a.c2 === b.c2) && (a.c1 === ETC1 || isFreeCate2(a.c2) ? a.t2.trim() === b.t2.trim() : true);

/**
 * 대·소분류 선택. 대분류 '기타'(43)나 소분류 '기타'(107)·미선택이면 이름을 직접 적는다 (옛 화면 규칙).
 * 한 번 고를 때마다 cate1·cate1_text·cate2·cate2_text 를 정확히 하나씩 보낸다(여러 줄 입력에서 줄이 어긋나지 않게).
 * row: 표 안 여러 줄 입력용(라벨 없이 두 칸). 칸 이름은 「3번째 줄 대분류」처럼 줄을 밝힌다(LineCells 와 같은 꼴).
 * optional: 고르지 않은 줄 허용
 */
export function CategoryPicker(props: {
  cate1: C1[];
  cate2: C2[];
  value?: { cate1: number | null; cate2: number | null; cate1_name: string | null; cate2_name: string | null };
  idPrefix?: string;
  /** 표 안 한 줄로 그릴 때 그 줄의 이름(예: "3번째"). 없으면 라벨 달린 양식 칸 */
  row?: string;
  optional?: boolean;
  /** 소분류 이름 최대 글자 수 (견적 줄 200, 법인카드 100) */
  max2?: number;
}) {
  const v = props.value;
  // 저장된 값(서버가 그려 준 것). 네 칸은 한 덩어리로 쥐고 되돌려 받는다: 따로 합치면 두 사람의 대분류·소분류가 섞인다(1차 검토 4)
  const now: Val = { c1: v?.cate1 ?? 0, t1: v?.cate1 === ETC1 ? v?.cate1_name ?? "" : "", c2: v?.cate2 ?? NONE2, t2: v?.cate2_name ?? "" };
  const name1 = (x: Val) => (x.c1 === ETC1 ? x.t1 : props.cate1.find((c) => c.cate_num === x.c1)?.cate_title ?? v?.cate1_name ?? "");
  const name2 = (x: Val) => (x.c1 === ETC1 || isFreeCate2(x.c2) ? x.t2 : props.cate2.find((c) => c.NUM === x.c2)?.SUBCATE_TIT ?? x.t2);
  const say = (x: Val) => [name1(x), name2(x)].filter(Boolean).join(" · ");
  const { box, val, setVal, clash, take } = useKeptValue<Val>({
    key: `cate:${props.idPrefix ?? "cat"}`, now, same,
    // 구분을 일반관리비·접대비로 바꾸면 분류 칸이 묶음째 꺼진다(CardKind). 내가 숨긴 칸이라 「다시 넣지 못했다」고 알리지 않는다
    tell: (x): string => inLocked(box.current) ? "" : `${props.row !== undefined ? rowLabel(props.row, "대분류·소분류") : "대분류·소분류"}: ${say(x) || "(미입력)"}`,
  });
  const { c1, t1, c2, t2 } = val;
  const subs = props.cate2.filter((x) => Number(x.CATE_NUM) === c1);
  const etc1 = c1 === ETC1;
  const free2 = etc1 || isFreeCate2(c2);
  const p = props.idPrefix ?? "cat";
  const bare = props.row !== undefined;
  const named = (what: string) => (bare ? rowLabel(props.row!, what) : undefined);
  const sel1 = (
    <select
      id={`${p}-1`}
      name="cate1"
      value={c1 === 0 ? (props.optional ? 0 : "") : c1}
      aria-label={named("대분류")}
      onChange={(e) => {
        const n = Number(e.target.value);
        setVal((o) => ({ ...o, c1: n, c2: NONE2 }));
      }}
      required={!props.optional}
    >
      <option value={props.optional ? 0 : ""}>대분류 선택</option>
      {c1 !== 0 && <GoneOption value={c1} list={props.cate1.map((c) => c.cate_num)} name={(c1 === v?.cate1 && v.cate1_name) || "선택한 대분류"} saved={c1 === v?.cate1} />}
      {props.cate1.map((c) => (
        <option key={c.cate_num} value={c.cate_num}>{c.cate_title}</option>
      ))}
    </select>
  );
  const text1 = etc1 ? (
    <input key="t1" id={`${p}-1t`} name="cate1_text" value={t1} onChange={(e) => { const s = e.target.value; setVal((o) => ({ ...o, t1: s })); }} maxLength={45} required placeholder="대분류 이름" aria-label={named("대분류 이름")} />
  ) : (
    <input key="t1h" type="hidden" name="cate1_text" value="" />
  );
  const sel2 = etc1 ? (
    <input key="c2h" type="hidden" name="cate2" value={NONE2} />
  ) : (
    <select id={`${p}-2`} name="cate2" value={c2} onChange={(e) => { const n = Number(e.target.value); setVal((o) => ({ ...o, c2: n })); }} aria-label={named("소분류")}>
      <option value={NONE2}>소분류 선택(직접 입력)</option>
      {!isFreeCate2(c2) && <GoneOption value={c2} list={subs.map((c) => c.NUM)} name={(c2 === v?.cate2 && v.cate2_name) || "선택한 소분류"} saved={c1 === v?.cate1 && c2 === v?.cate2} />}
      {subs.map((c) => (
        <option key={c.NUM} value={c.NUM}>{c.SUBCATE_TIT}</option>
      ))}
    </select>
  );
  const text2 = free2 ? (
    <input key="t2" id={`${p}-2t`} name="cate2_text" value={t2} onChange={(e) => { const s = e.target.value; setVal((o) => ({ ...o, t2: s })); }} maxLength={props.max2 ?? 200} placeholder={bare ? "소분류 이름" : undefined} aria-label={named("소분류 이름")} />
  ) : (
    <input key="t2h" type="hidden" name="cate2_text" value="" />
  );
  if (bare)
    return (
      <>
        <td className="pick m-full" data-l="대분류" data-keep-own="" ref={box as React.Ref<HTMLTableCellElement>}>{sel1}{text1}</td>
        <td className="pick m-full" data-l="소분류" data-keep-own="">{sel2}{text2}</td>
      </>
    );
  return (
    <div className="keep-own" data-keep-own="" data-clash={clash ? "1" : undefined} ref={box as React.Ref<HTMLDivElement>}>
      <label><FieldName req={!props.optional}>대분류</FieldName>{sel1}</label>
      {etc1 ? <label><FieldName req>대분류 이름</FieldName>{text1}</label> : text1}
      {etc1 ? sel2 : <label>소분류{sel2}</label>}
      {free2 ? <label>소분류 이름{text2}</label> : text2}
      {clash && <ClashNote label="대분류·소분류" other={say(clash)} onTake={take} />}
    </div>
  );
}
