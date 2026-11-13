"use client";
import { useState } from "react";

type C1 = { cate_num: number; cate_title: string };
type C2 = { NUM: number; CATE_NUM: string; SUBCATE_TIT: string };

const ETC1 = 43;
const ETC2 = 107;
const NONE2 = 1000;

/** 대·소분류 선택. 대분류 '기타'(43)나 소분류 '기타'(107)·미선택이면 이름을 직접 적는다 (옛 화면 규칙). */
export function CategoryPicker(props: {
  cate1: C1[];
  cate2: C2[];
  value?: { cate1: number | null; cate2: number | null; cate1_name: string | null; cate2_name: string | null };
  idPrefix?: string;
}) {
  const v = props.value;
  const [c1, setC1] = useState<number>(v?.cate1 ?? 0);
  const [c2, setC2] = useState<number>(v?.cate2 ?? NONE2);
  const subs = props.cate2.filter((x) => Number(x.CATE_NUM) === c1);
  const etc1 = c1 === ETC1;
  const free2 = etc1 || c2 === ETC2 || c2 === NONE2 || c2 === 0;
  const p = props.idPrefix ?? "cat";
  return (
    <>
      <label>
        대분류
        <select
          id={`${p}-1`}
          name="cate1"
          value={c1}
          onChange={(e) => {
            setC1(Number(e.target.value));
            setC2(NONE2);
          }}
          required
        >
          <option value={0}>대분류 선택</option>
          {props.cate1.map((c) => (
            <option key={c.cate_num} value={c.cate_num}>{c.cate_title}</option>
          ))}
        </select>
      </label>
      {etc1 && (
        <label>
          대분류 이름
          <input id={`${p}-1t`} name="cate1_text" defaultValue={v?.cate1 === ETC1 ? v?.cate1_name ?? "" : ""} maxLength={45} required />
        </label>
      )}
      {!etc1 && <input type="hidden" name="cate1_text" value="" />}
      {etc1 ? (
        <input type="hidden" name="cate2" value={NONE2} />
      ) : (
        <label>
          소분류
          <select id={`${p}-2`} name="cate2" value={c2} onChange={(e) => setC2(Number(e.target.value))}>
            <option value={NONE2}>소분류 선택(직접 입력)</option>
            {subs.map((c) => (
              <option key={c.NUM} value={c.NUM}>{c.SUBCATE_TIT}</option>
            ))}
          </select>
        </label>
      )}
      {free2 ? (
        <label>
          소분류 이름
          <input id={`${p}-2t`} name="cate2_text" defaultValue={free2 && v ? v.cate2_name ?? "" : ""} maxLength={200} />
        </label>
      ) : (
        <input type="hidden" name="cate2_text" value="" />
      )}
    </>
  );
}
