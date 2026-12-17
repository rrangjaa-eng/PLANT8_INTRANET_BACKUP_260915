"use client";
import { useState } from "react";
import { rowLabel } from "@/lib/form";
import { CATE1_ETC as ETC1, CATE2_NONE as NONE2, isFreeCate2 } from "@/lib/cateRules";

type C1 = { cate_num: number; cate_title: string };
type C2 = { NUM: number; CATE_NUM: string; SUBCATE_TIT: string };

/**
 * 대·소분류 선택. 대분류 '기타'(43)나 소분류 '기타'(107)·미선택이면 이름을 직접 적는다 (옛 화면 규칙).
 * 한 번 고를 때마다 cate1·cate1_text·cate2·cate2_text 를 정확히 하나씩 보낸다(여러 줄 입력에서 줄이 어긋나지 않게).
 * row: 표 안 여러 줄 입력용(라벨 없이 두 칸). 칸 이름은 「3번째 줄 대분류」처럼 줄을 밝힌다(다른 분야 A-04, LineCells 와 같은 꼴).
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
  const [c1, setC1] = useState<number>(v?.cate1 ?? 0);
  const [c2, setC2] = useState<number>(v?.cate2 ?? NONE2);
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
        setC1(Number(e.target.value));
        setC2(NONE2);
      }}
      required={!props.optional}
    >
      <option value={props.optional ? 0 : ""}>대분류 선택</option>
      {props.cate1.map((c) => (
        <option key={c.cate_num} value={c.cate_num}>{c.cate_title}</option>
      ))}
    </select>
  );
  const text1 = etc1 ? (
    <input key="t" id={`${p}-1t`} name="cate1_text" defaultValue={v?.cate1 === ETC1 ? v?.cate1_name ?? "" : ""} maxLength={45} required placeholder="대분류 이름" aria-label={named("대분류 이름")} />
  ) : (
    <input key="h" type="hidden" name="cate1_text" value="" />
  );
  const sel2 = etc1 ? (
    <input key="h" type="hidden" name="cate2" value={NONE2} />
  ) : (
    <select id={`${p}-2`} name="cate2" value={c2} onChange={(e) => setC2(Number(e.target.value))} aria-label={named("소분류")}>
      <option value={NONE2}>소분류 선택(직접 입력)</option>
      {subs.map((c) => (
        <option key={c.NUM} value={c.NUM}>{c.SUBCATE_TIT}</option>
      ))}
    </select>
  );
  const text2 = free2 ? (
    <input key="t" id={`${p}-2t`} name="cate2_text" defaultValue={v ? v.cate2_name ?? "" : ""} maxLength={props.max2 ?? 200} placeholder={bare ? "소분류 이름" : undefined} aria-label={named("소분류 이름")} />
  ) : (
    <input key="h" type="hidden" name="cate2_text" value="" />
  );
  if (bare)
    return (
      <>
        <td className="pick">{sel1}{text1}</td>
        <td className="pick">{sel2}{text2}</td>
      </>
    );
  return (
    <>
      <label>대분류{sel1}</label>
      {etc1 ? <label>대분류 이름{text1}</label> : text1}
      {etc1 ? sel2 : <label>소분류{sel2}</label>}
      {free2 ? <label>소분류 이름{text2}</label> : text2}
    </>
  );
}
