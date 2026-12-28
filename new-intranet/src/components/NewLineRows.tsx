"use client";
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { fmtAmount } from "@/lib/money";
import { FORM_SAVED, useKeepGroup } from "./keepGroup";
import { addLineRow } from "@/app/(app)/projects/lineActions";
import { previewAmounts, typed as n } from "./AmountFields";
import { PARTNER_LIST } from "./PartnerNames";
import { AmountInput } from "./AmountInput";
import { AdjustRemark, Cates } from "./LineCells";
import type { Vals } from "@/lib/lineMerge";
import { NEW_LINE_MAX as MAX } from "@/lib/rules";
import { CATE1_ETC as ETC1 } from "@/lib/cateRules";
import { rowLabel, rowName } from "@/lib/form";
import { typedText } from "@/lib/lineNotes";
import { hush, lostRow, tell, useRowAct } from "./RowToasts";
import { sendDone, sendToken } from "./sendOnce";

const ADD = "p8:addrow";
const FULL = `새 항목은 한 번에 ${MAX}개까지 추가할 수 있습니다. 「일괄 저장」으로 등록한 뒤 다시 추가해 주세요.`;

/** 「줄 추가」 단추: 페이먼트 표 맨 아래에 빈 줄을 하나 더한다 (표 밖 어디에 두어도 된다) */
export function AddRowButton({ children = "항목 추가" }: { children?: React.ReactNode }) {
  return <button type="button" className="btn" onClick={() => window.dispatchEvent(new Event(ADD))}>{children}</button>;
}

const BLANK: Vals = { c1: 0, t1: "", t2: "", price: "", qty: "1", days: "1", exe: "", company: "", remark: "", adj: false };
const touchedOf = (v: Vals) => !!(v.c1 || v.t1.trim() || v.t2.trim() || v.price.trim() || v.exe.trim() || v.company.trim() || v.remark.trim());

/**
 * 페이먼트 표 안에서 새 줄을 적는다 (아래 따로 둔 등록 칸이 아니라 등록된 줄들이 있는 표에 줄을 더한다).
 * 줄의 「등록」은 그 줄만 바로 등록하고, 표 바깥의 「일괄 저장」은 고친 줄 저장과 함께 새 줄을 모두 등록한다(칸은 form 속성으로 그 폼에 속한다).
 * 아무것도 적지 않은 새 줄은 등록하지 않는다.
 */
/** adjustOnly: 관리팀·대표 승인으로 잠긴 프로젝트에 관리팀이 더하는 줄. 조정 줄만 더할 수 있어 「조정」이 켜진 채 고정된다 */
export function NewLineRows({ form, pro, adjustOnly = false }: { form: string; pro: number; adjustOnly?: boolean }) {
  // init: 되돌려 받은 줄의 처음 값(없으면 빈 줄)
  const [rows, setRows] = useState<{ id: number; init?: Vals }[]>([]);
  /** 줄마다 지금 적힌 값 (NewRow 가 적는다) */
  const typed = useRef(new Map<number, Vals>());
  const cates = useContext(Cates);
  const count = useRef(0);
  count.current = rows.length;
  const next = useRef(0);
  const focus = useRef(false);
  const last = useRef<HTMLTableRowElement>(null);

  useEffect(() => {
    const add = () => {
      if (count.current >= MAX) return tell({ ok: false, msg: FULL });
      focus.current = true;
      const id = next.current++;
      setRows((r) => (r.length >= MAX ? r : [...r, { id }]));
    };
    window.addEventListener(ADD, add);
    return () => window.removeEventListener(ADD, add);
  }, []);

  // 「일괄 저장」이 끝나면 새 줄을 비운다. 다른 단추(줄 삭제 등)의 완료 안내에는 비우지 않는다
  useEffect(() => {
    const done = (e: Event) => (e as CustomEvent<HTMLFormElement>).detail.getAttribute("id") === form && setRows([]);
    window.addEventListener(FORM_SAVED, done);
    return () => window.removeEventListener(FORM_SAVED, done);
  }, [form]);

  // 저장이 거절되거나 로그인이 풀렸다 돌아오면 적던 새 줄을 통째로 다시 만든다(줄 수·「조정」까지)
  useKeepGroup({
    key: "new-lines",
    form: () => document.getElementById(form) as HTMLFormElement | null,
    get: () => (rows.length ? { orig: [], mine: rows.map((r) => typed.current.get(r.id) ?? BLANK) } : null),
    put: (_orig, mine) => {
      const base = next.current;
      const list = (mine as Vals[]).slice(0, MAX);
      next.current += list.length;
      setRows(list.map((init, k) => ({ id: base + k, init })));
      return list.some(touchedOf);
    },
  });

  // 줄이 빠지거나 등록되어 한도 아래로 내려가면 한도 안내를 치운다
  const room = rows.length < MAX;
  useEffect(() => { if (room) hush(FULL); }, [room]);

  // 적던 새 줄이 있는데 화면을 새로 받아 더할 수 없게 되면(그사이 승인됨) 적던 내용을 아래 자리에 남긴다
  const typing = useRef<Parameters<typeof lostRow>[2][]>([]);
  useLayoutEffect(() => () => {
    for (const x of typing.current) lostRow(pro, form, x);
  }, [pro, form]);
  const listen = (id: number) => (x: Vals | null) => {
    if (x) typed.current.set(id, x);
    else typed.current.delete(id);
    typing.current = rows.flatMap((r, k) => {
      const v = typed.current.get(r.id);
      return v && touchedOf(v) ? [{ key: `new-${r.id}`, label: `${rowName(k, "새 ")} 항목`, text: typedText(BLANK, v, (c) => cates.c1.find((y) => y.cate_num === c)?.cate_title ?? "") }] : [];
    });
  };

  useEffect(() => {
    if (focus.current) {
      focus.current = false;
      last.current?.scrollIntoView({ block: "nearest" });
      last.current?.querySelector<HTMLSelectElement>("select")?.focus();
    }
    // 새 줄이 등록되거나 빠져 저장하지 않은 줄이 남지 않으면 「떠날까요?」 물음(InputGuard)을 푼다
    window.dispatchEvent(new CustomEvent("p8:rowclean", { detail: form }));
  }, [rows, form]);

  return rows.map(({ id, init }, i) => (
    <NewRow key={id} init={init} onVals={listen(id)} row={rowName(i, "새 ")} kind={`line-new:${pro}:${id}`} form={form} pro={pro} adjustOnly={adjustOnly}
      trRef={i === rows.length - 1 ? last : undefined} onGone={() => setRows((r) => r.filter((x) => x.id !== id))} />
  ));
}

/** kind: 이 줄의 한 번용 표 이름(sendOnce) */
function NewRow({ row, kind, init, onVals, form: f, pro, adjustOnly, trRef, onGone }: { row: string; kind: string; init?: Vals; onVals: (v: Vals | null) => void; form: string; pro: number; adjustOnly: boolean; trRef?: React.Ref<HTMLTableRowElement>; onGone: () => void }) {
  const cates = useContext(Cates);
  const [v, setV] = useState<Vals>(init ?? BLANK);
  const tell = useRef(onVals);
  useLayoutEffect(() => { tell.current(v); }, [v]);
  useLayoutEffect(() => () => tell.current(null), []);
  const { busy, run } = useRowAct();
  // 잠갔던 줄이 거절로 풀리면 초점을 누른 단추로 되돌린다(다른 칸으로 옮겨 가 있으면 그대로)
  const btn = useRef<HTMLButtonElement>(null), sent = useRef(false);
  useEffect(() => {
    if (busy) sent.current = true;
    else if (sent.current) {
      sent.current = false;
      if (document.activeElement === document.body) btn.current?.focus({ preventScroll: true });
    }
  }, [busy]);
  const touched = touchedOf(v);

  const set = (k: Exclude<keyof Vals, "c1">) => (s: string) => setV((o) => ({ ...o, [k]: s }));
  const text = (k: "t1" | "t2" | "company" | "remark") => (e: React.ChangeEvent<HTMLInputElement>) => set(k)(e.target.value);

  const save = () => {
    // 응답이 끊긴 뒤 같은 내용으로 다시 누르면 같은 표라 두 번 등록되지 않고, 고쳐서 누르면 새 표라 고친 값이 등록된다(sendOnce)
    run(() => addLineRow({
      pro_num: pro, once: sendToken(kind, JSON.stringify(v)),
      cate1: String(v.c1), cate1_text: v.t1, cate2_text: v.t2,
      price: v.price, qty: v.qty, days: v.days, execute: v.exe, company: v.company, remark: v.remark,
      adjust: adjustOnly || v.adj || n(v.exe, true) < 0 ? "Y" : "",
    }), {
      done: (r) => {
        if (!r.ok) return;
        sendDone(kind);
        onGone(); // 등록된 항목은 화면을 다시 불러오면 위 줄들 사이에 나타난다. 다른 항목에 적던 내용은 남는다
      },
    });
  };

  const { expect, benefit } = previewAmounts({ price: v.price, qty: v.qty, days: v.days, execute: v.exe });
  const etc1 = v.c1 === ETC1;
  return (
    <tr ref={trRef} className="new-row" data-keep-own="" inert={busy}>
      {/* inert: 등록을 기다리는 동안 이 줄을 잠근다. 그사이 더 적은 값은 등록되지 않은 채 줄과 함께 사라진다 */}
      <td className="c" />
      <td className="pick">
        <select className="cell in" form={f} name="n_cate1" value={v.c1} aria-label={rowLabel(row, "대분류")} onChange={(e) => setV((o) => ({ ...o, c1: Number(e.target.value), t1: "", t2: "" }))}>
          <option value={0}>대분류 선택</option>
          {cates.c1.map((c) => <option key={c.cate_num} value={c.cate_num}>{c.cate_title}</option>)}
        </select>
        {etc1 ? (
          <input key="t" className="cell in" form={f} name="n_cate1_text" value={v.t1} onChange={text("t1")} maxLength={45} placeholder="대분류 이름" aria-label={rowLabel(row, "대분류 이름")} />
        ) : (
          <input key="h" type="hidden" form={f} name="n_cate1_text" value="" />
        )}
      </td>
      <td className="pick">
        <input className="cell in" form={f} name="n_cate2_text" value={v.t2} onChange={text("t2")} list={etc1 || !v.c1 ? undefined : `sub-${v.c1}`} maxLength={200} placeholder="소분류" title={v.t2 || "목록에서 고르거나 이름을 직접 적습니다"} aria-label={rowLabel(row, "소분류")} />
      </td>
      <td><AmountInput className="cell n in" form={f} name="n_price" value={v.price} onValue={set("price")} neg aria-label={rowLabel(row, "단가")} /></td>
      <td className="few"><AmountInput className="cell n in" form={f} name="n_qty" value={v.qty} onValue={set("qty")} aria-label={rowLabel(row, "수량")} /></td>
      <td className="few"><AmountInput className="cell n in" form={f} name="n_days" value={v.days} onValue={set("days")} aria-label={rowLabel(row, "일수")} /></td>
      <td><span className="cell n calc">{fmtAmount(expect)}</span></td>
      <td><AmountInput className="cell n in" form={f} name="n_execute" value={v.exe} onValue={set("exe")} neg aria-label={rowLabel(row, "실행가")} /></td>
      <td><span className="cell n calc">{fmtAmount(benefit)}</span></td>
      <td><input className="cell in" form={f} name="n_company" value={v.company} onChange={text("company")} list={PARTNER_LIST} maxLength={500} aria-label={rowLabel(row, "업체명")} /></td>
      <td>
        <AdjustRemark form={f} prefix="n" label={row} remark={v.remark} onRemark={set("remark")} adj={v.adj} onAdj={(b) => setV((o) => ({ ...o, adj: b }))}
          negative={n(v.exe, true) < 0} fixed={adjustOnly} />
      </td>
      <td className="row-actions">
        <button ref={btn} type="button" className={`btn small row-save${touched ? " primary" : ""}`} onClick={save} disabled={busy} data-unsaved={touched ? f : undefined} title="이 항목만 바로 등록합니다" aria-label={rowLabel(row, "등록")}>
          {busy ? "등록 중" : "등록"}
        </button>
        <button type="button" className="btn small" onClick={() => onGone()} disabled={busy} aria-label={rowLabel(row, "빼기")}>빼기</button>
      </td>
      <td />
    </tr>
  );
}
