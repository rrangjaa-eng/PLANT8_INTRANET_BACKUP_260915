"use client";
import { createContext, useContext, useLayoutEffect, useRef } from "react";
import { AmountInput } from "./AmountInput";
import { gridRow } from "./entryGrid";
import { GoneOption } from "./GoneOption";
import { PARTNER_LIST } from "./PartnerNames";
import { fmtAmount } from "@/lib/money";
import { rowLabel } from "@/lib/form";
import { CATE1_ETC as ETC1, isFreeCate2 } from "@/lib/cateRules";
import { gainCls, moneyCls, previewAmounts } from "@/lib/rules";
import { cate1Of, isAdjust, type Key, type Vals } from "@/lib/lineMerge";
import { cate1Unread, type C1, type C2 } from "@/lib/pasteCells";

/**
 * 견적 항목 한 줄의 입력 칸. 견적서의 입력 표(QuoteRows), 실행가 표의 저장된 항목(LineCells)과 새 항목(NewLineRows)이 모두 이 칸을 쓴다.
 * 예전엔 세 곳이 같은 칸을 따로 그려, 견적서는 분류 칸이 셋이고 실행가는 둘인 것처럼 같은 항목을 서로 다르게 입력했다.
 */

export const Cates = createContext<{ c1: C1[]; c2: C2[] }>({ c1: [], c2: [] });

const subs = (c: C1, c2: C2[]) => [...new Set(c2.filter((x) => Number(x.CATE_NUM) === c.cate_num && !isFreeCate2(x.NUM)).map((x) => x.SUBCATE_TIT))];
/** 대분류를 고르기 전의 소분류 목록에 적는 이름: 「MC(인건비)」 */
const subName = (sub: string, c: C1) => `${sub}(${c.cate_title})`;
/** 그 이름에서 고른 대분류와 소분류 */
const subPick = (s: string, c1: C1[], c2: C2[]) => {
  for (const c of c1) for (const sub of subs(c, c2)) if (subName(sub, c) === s) return { c, sub };
  return null;
};

/** 표의 줄들이 함께 쓰는 분류 목록. 소분류 고르기 목록(datalist)은 대분류마다 하나씩, 대분류를 고르기 전에 쓰는 전체 목록 하나만 그린다 */
export function LineCates({ cate1, cate2, children }: { cate1: C1[]; cate2: C2[]; children: React.ReactNode }) {
  return (
    <Cates.Provider value={{ c1: cate1, c2: cate2 }}>
      {cate1.map((c) => (
        <datalist key={c.cate_num} id={`sub-${c.cate_num}`}>
          {subs(c, cate2).map((x) => <option key={x} value={x} />)}
        </datalist>
      ))}
      <datalist id="sub-all">{cate1.flatMap((c) => subs(c, cate2).map((x) => <option key={`${c.cate_num}-${x}`} value={subName(x, c)} />))}</datalist>
      {children}
    </Cates.Provider>
  );
}

/** 종이에 찍는 칸의 값. 적는 칸은 브라우저가 정한 폭을 차지하고 넘친 글자를 자르므로, 인쇄에서는 칸을 빼고(globals.css) 이 글자를 찍는다 */
export const Printed = ({ n, children }: { n?: boolean; children: string }) => <span className={n ? "printonly n" : "printonly"}>{children}</span>;

/**
 * 비고 칸과 「조정」 고르기 (조정 줄: 지급 없이 합계만 바로잡는 줄). 실행가 표의 저장된 항목과 새 항목이 함께 쓴다.
 * 고르는 칸은 저장 폼에 속하되 이름이 없다: 폼에 속해야 「조정」만 바꾼 것도 적던 내용으로 안다(5차 검토 9). 보내는 것은 숨은 칸이다.
 * 실행가가 마이너스면 고르지 않아도 조정 줄이라 칸이 켜진 채 잠긴다. 조정 줄은 비고에 사유를 꼭 적는다(서버 rules.adjustReasonProblem 이 막는다).
 * 숨은 칸(머리말 + adjust)이 "Y"/"" 를 늘 보내 「일괄 저장」에서 줄마다 하나씩 짝이 맞는다.
 */
function AdjustRemark(props: {
  form: string; pre: string; label: string; remark: string; onRemark: (s: string) => void;
  adj: boolean; onAdj: (b: boolean) => void; negative: boolean; fixed?: boolean; can?: boolean;
  /** 두 사람이 다르게 고친 비고, 조정 표시 (LineCells) */
  mark?: (k: "remark" | "adj") => { "data-clash"?: string }; note?: (k: "remark") => React.ReactNode;
}) {
  const on = props.adj || props.negative || !!props.fixed;
  const can = props.can !== false;
  return (
    <span className="adjust-remark">
      <input type="hidden" form={props.form} name={`${props.pre}adjust`} value={can && on ? "Y" : ""} />
      {can && (
        <label className="adjust-pick" {...props.mark?.("adj")} title={props.negative ? "실행가가 마이너스인 항목은 조정 항목입니다" : props.fixed ? "승인이 끝난 프로젝트에는 조정 항목만 추가할 수 있습니다" : "지급 없이 합계만 조정하는 항목 (페이먼트로 올리지 않습니다)"}>
          <input type="checkbox" form={props.form} checked={on} disabled={props.negative || props.fixed} onChange={(e) => props.onAdj(e.target.checked)} aria-label={rowLabel(props.label, "조정 항목으로")} />
          조정
        </label>
      )}
      <input
        className={`cell in${can && on && !props.remark.trim() ? " need" : ""}`}
        form={props.form}
        name={`${props.pre}remark`}
        value={props.remark}
        onChange={(e) => props.onRemark(e.target.value)}
        maxLength={500}
        placeholder={can && on ? "사유 입력(필수)" : undefined}
        aria-label={rowLabel(props.label, can && on ? "조정 사유" : "비고")}
        {...props.mark?.("remark")}
      />
      <Printed>{props.remark}</Printed>
      {props.note?.("remark")}
    </span>
  );
}

/**
 * 분류를 고르거나 적는 칸. PC에서는 쓰지 않는 동안 이름을 칸 위에 두 줄까지 그린다: 입력 칸과 고르는 칸의 글은 한 줄뿐이라
 * 「AGENCY PLANNING / MARKETING」 같은 이름이 늘 잘렸다. 칸을 누르면 원래 글이 나온다(globals.css .pick-box).
 */
function PickBox({ name, children }: { name: string; children: React.ReactNode }) {
  return <span className="pick-box">{children}{name.trim() !== "" && <span className="pick-name" aria-hidden="true"><span>{name.replaceAll("(", "\u200b(")}</span></span>}</span>;
}

type Mark = { "data-clash"?: string };
/** 칸을 눈에 띄게: 못 맞춘 대분류, 소분류만 적은 줄의 대분류, 사유 없는 조정 항목의 비고 */
const need = (cls: string, on: boolean) => [cls, on ? "need" : ""].filter(Boolean).join(" ") || undefined;

export function EntryCells({ v, set, pre, row, form, full, id, lead, kept, mark, note, under, print, adjust }: {
  v: Vals; set: (fn: (o: Vals) => Vals) => void;
  /** 보낼 칸 이름의 머리말: 견적서 "", 저장된 항목 "l_", 새 항목 "n_" */
  pre: "" | "l_" | "n_";
  /** 칸 이름(aria-label)에 밝힐 줄 */
  row: string;
  /** 칸이 표 바깥의 폼에 속할 때 그 폼 */
  form?: string;
  /** 실행가 표: 실행가·매출이익·업체명 칸과 「조정」까지. 없으면 견적서 표 */
  full?: boolean;
  id?: string;
  /** 첫 칸에 함께 둘 숨은 칸 */
  lead?: React.ReactNode;
  /** 저장돼 있던 대분류: 지금 목록에 없어도(사용 중지·삭제) 되돌릴 수 있게 남긴다 */
  kept?: { c1: number; name: string };
  /** 두 사람이 다르게 고친 칸의 표시와 그 아래 글 */
  mark?: (k: Key | "adj") => Mark; note?: (k: Key) => React.ReactNode;
  /** 소분류 칸 아래에 둘 글 */
  under?: React.ReactNode;
  /** 인쇄용 글자도 그린다 */
  print?: boolean;
  adjust?: { can?: boolean; fixed?: boolean };
}) {
  const { c1, c2 } = useContext(Cates);
  const first = useRef<HTMLTableCellElement>(null);
  // 붙여 넣기가 이 줄의 값을 읽고 바꾸게 알린다
  useLayoutEffect(() => gridRow(first.current?.parentElement, { v, set }), [v, set]);
  const put = (k: Exclude<keyof Vals, "c1" | "n1" | "adj">) => (s: string) => set((o) => ({ ...o, [k]: s }));
  const text = (k: "t1" | "company" | "remark") => (e: React.ChangeEvent<HTMLInputElement>) => put(k)(e.target.value);
  const cell = full ? "cell in" : "", num = full ? "cell n in" : "num";
  const m = (k: Key) => mark?.(k) ?? {};
  const paper = (s: string, n?: boolean) => print && <Printed n={n}>{s}</Printed>;
  const ids = c1.map((c) => c.cate_num), etc1 = v.c1 === ETC1;
  const name1 = cate1Of(v, (x) => c1.find((c) => c.cate_num === x)?.cate_title);
  const old1 = kept?.c1 ?? 0;
  // 붙여 넣은 대분류 글이 목록에 없다: 글을 보이고, 고르기 전에는 저장되지 않는다
  const unread = cate1Unread(v) && !(kept && !old1 && v.n1 === kept.name);
  const pick2 = (s: string) => {
    const hit = v.c1 ? null : subPick(s, c1, c2);
    set((o) => (hit ? { ...o, c1: hit.c.cate_num, n1: hit.c.cate_title, t1: "", t2: hit.sub } : { ...o, t2: s }));
  };
  const { expect, benefit } = previewAmounts({ price: v.price, qty: v.qty, days: v.days, execute: v.exe });
  const wide = full ? "pick" : "pick m-full";
  return (
    <>
      <td className={wide} data-l="대분류" ref={first}>
        {lead}
        <PickBox name={full ? name1 : ""}><select
          id={id && `${id}-1`}
          className={need(cell, unread || (!v.c1 && v.t2.trim() !== "" && !(kept && !old1)))}
          form={form}
          name={`${pre}cate1`}
          value={unread ? "" : v.c1}
          required={unread}
          title={name1 || undefined}
          aria-label={rowLabel(row, "대분류")}
          {...m("cate")}
          // 대분류를 바꾸면 소분류는 그 대분류의 목록에서 다시 고른다. 대분류 없이 먼저 적은 소분류는 그대로 둔다
          onChange={(e) => { const c = Number(e.target.value), n1 = c ? e.target.selectedOptions[0]?.text : undefined; set((o) => ({ ...o, c1: c, n1, t1: "", t2: o.c1 ? "" : o.t2 })); }}
        >
          {/* 쥔 값의 선택지는 늘 둔다: 없으면 브라우저가 첫 선택지를 고른 것처럼 보이고 보낸다(5차 검토 29) */}
          {unread && <option value="">{v.n1}</option>}
          {(!old1 || !v.c1) && <option value={0}>{(kept && !old1 && kept.name) || "대분류 선택"}</option>}
          {/* 이 줄에 적혀 있던 대분류가 목록에 없으면(사용 중지·삭제) 다른 것으로 바꿨다가도 되돌릴 수 있게 남긴다 */}
          {kept && old1 > 0 && <GoneOption value={old1} list={ids} name={kept.name} saved />}
          {v.c1 > 0 && v.c1 !== old1 && <GoneOption value={v.c1} list={ids} name={name1} />}
          {c1.map((c) => <option key={c.cate_num} value={c.cate_num}>{c.cate_title}</option>)}
        </select></PickBox>
        {etc1 ? (
          <input key="t" id={id && `${id}-1t`} className={cell || undefined} form={form} name={`${pre}cate1_text`} value={v.t1} onChange={text("t1")} maxLength={45} placeholder="대분류 이름" aria-label={rowLabel(row, "대분류 이름")} />
        ) : (
          <input key="h" type="hidden" form={form} name={`${pre}cate1_text`} value="" />
        )}
        {paper(name1)}
      </td>
      <td className={wide} data-l="소분류">
        <PickBox name={full ? v.t2 : ""}><input
          id={id && `${id}-2t`}
          className={cell || undefined}
          form={form}
          name={`${pre}cate2_text`}
          value={v.t2}
          onChange={(e) => pick2(e.target.value)}
          data-list={etc1 ? undefined : v.c1 ? `sub-${v.c1}` : "sub-all"}
          maxLength={200}
          title={v.t2 || "목록에서 선택하거나 이름을 직접 입력합니다"}
          placeholder="소분류"
          aria-label={rowLabel(row, "소분류")}
          {...m("cate")}
        /></PickBox>
        {paper(v.t2)}
        {note?.("cate")}
        {under}
      </td>
      <td data-l="단가"><AmountInput className={num} form={form} name={`${pre}price`} value={v.price} onValue={put("price")} neg aria-label={rowLabel(row, "단가")} {...m("price")} />{paper(v.price, true)}{note?.("price")}</td>
      <td className="few" data-l="수량"><AmountInput className={num} form={form} name={`${pre}qty`} value={v.qty} onValue={put("qty")} aria-label={rowLabel(row, "수량")} {...m("qty")} />{paper(v.qty, true)}{note?.("qty")}</td>
      <td className="few day" data-l="일"><AmountInput className={num} form={form} name={`${pre}days`} value={v.days} onValue={put("days")} aria-label={rowLabel(row, "일수")} {...m("days")} />{paper(v.days, true)}{note?.("days")}</td>
      <td className={full ? moneyCls(expect, expect - benefit) : undefined} data-l="견적가">{full ? <span className="cell n calc">{fmtAmount(expect)}</span> : <input className="num calc" value={fmtAmount(expect)} readOnly tabIndex={-1} aria-label={rowLabel(row, "견적가")} />}</td>
      {full && <>
        <td className="exe" data-l="실행가"><AmountInput className={num} form={form} name={`${pre}execute`} value={v.exe} onValue={put("exe")} neg aria-label={rowLabel(row, "실행가")} {...m("exe")} />{paper(v.exe, true)}{note?.("exe")}</td>
        <td className={gainCls(expect, expect - benefit)} data-l="매출이익"><span className="cell n calc">{fmtAmount(benefit)}</span></td>
        <td className="co" title={v.company || undefined} data-l="업체명"><input className={cell} form={form} name={`${pre}company`} value={v.company} onChange={text("company")} data-list={PARTNER_LIST} maxLength={500} aria-label={rowLabel(row, "업체명")} {...m("company")} />{paper(v.company)}{note?.("company")}</td>
      </>}
      <td className={full ? "memo" : "l"} data-l="비고">
        {full
          ? <AdjustRemark form={form!} pre={pre} label={row} remark={v.remark} onRemark={put("remark")} adj={v.adj} onAdj={(b) => set((o) => ({ ...o, adj: b }))} negative={isAdjust({ ...v, adj: false })} can={adjust?.can} fixed={adjust?.fixed} mark={mark} note={note} />
          : <input name={`${pre}remark`} value={v.remark} onChange={text("remark")} maxLength={500} aria-label={rowLabel(row, "비고")} />}
      </td>
    </>
  );
}
