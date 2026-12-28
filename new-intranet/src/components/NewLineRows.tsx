"use client";
import { useCallback, useContext, useEffect, useRef, useState, useTransition } from "react";
import { fmtAmount } from "@/lib/money";
import { ROWS, SENT } from "./ActionForm";
import { addLineRow } from "@/app/(app)/projects/lineActions";
import { previewAmounts, typed as n } from "./AmountFields";
import { AmountInput } from "./AmountInput";
import { AdjustRemark, Cates, sendOne, useRowKeep } from "./LineCells";
import { NEW_LINE_MAX as MAX } from "@/lib/rules";
import { CATE1_ETC as ETC1 } from "@/lib/cateRules";
import { rowLabel, rowName } from "@/lib/form";
import { BLANK, itemTouched, type Vals } from "@/lib/lineMerge";
import { keepOld, newUuid, refreshTable, sendRow, tableLocked, takeNews, watchLeft, type KeptNew } from "@/lib/rowKeep";
import { notify, unnotify } from "@/lib/rowNotice";

const ADD = "p8:addrow";
const FULL = `새 항목은 한 번에 ${MAX}개까지 추가할 수 있습니다. 「일괄 저장」으로 등록한 뒤 다시 추가해 주세요.`;
/** 「줄 추가」 단추: 페이먼트 표 맨 아래에 빈 줄을 하나 더한다 (표 밖 어디에 두어도 된다) */
export function AddRowButton({ children = "항목 추가" }: { children?: React.ReactNode }) {
  return <button type="button" className="btn" data-table-lock="" data-add-row="" onClick={() => window.dispatchEvent(new Event(ADD))}>{children}</button>;
}

/**
 * 페이먼트 표 안에서 새 줄을 적는다 (아래 따로 둔 등록 칸이 아니라 등록된 줄들이 있는 표에 줄을 더한다).
 * 줄의 「등록」은 그 줄만 바로 등록하고, 표 바깥의 「일괄 저장」은 고친 줄 저장과 함께 새 줄을 모두 등록한다(칸은 form 속성으로 그 폼에 속한다).
 * 아무것도 적지 않은 새 줄은 등록하지 않는다. 무엇이든 적은 줄은(수량만이라도) 등록할 것으로 보고, 빠진 칸이 있으면 알린다(lineMerge.itemTouched).
 */
/** adjustOnly: 관리팀·대표 승인으로 잠긴 프로젝트에 관리팀이 더하는 줄. 조정 줄만 더할 수 있어 「조정」이 켜진 채 고정된다.
 * 이 값이 바뀌면 화면이 key 로 이 부품을 새로 그린다: 적던 항목은 rowKeep 을 거쳐, 바뀐 화면에서도 뜻이 같은 것만 다시 채워진다(fitsNew) */
export function NewLineRows({ form, pro, adjustOnly = false }: { form: string; pro: number; adjustOnly?: boolean }) {
  const [rows, setRows] = useState<number[]>([]);
  /** 등록됐거나 뺀 항목: 표에서 사라져도 적던 것으로 치지 않는다 */
  const gone = useRef(new Set<number>());
  /** 등록한 항목이 사라지면 초점을 다음 새 항목이나 「항목 추가」로 옮긴다 */
  const refocus = useRef(false);
  const count = useRef(0);
  count.current = rows.length;
  const next = useRef(0);
  const focus = useRef(false);
  const last = useRef<HTMLTableRowElement>(null);

  useEffect(() => {
    const add = () => {
      if (tableLocked()) return; // 보낸 저장의 답을 기다리는 중: 지금 더한 항목은 저장이 끝날 때 함께 비워진다
      if (count.current >= MAX) return notify({ ok: false, msg: FULL });
      focus.current = true;
      const id = next.current++;
      setRows((r) => (r.length >= MAX ? r : [...r, id]));
    };
    window.addEventListener(ADD, add);
    return () => window.removeEventListener(ADD, add);
  }, []);

  // 「일괄 저장」이 끝났는데 표가 그대로 떠 있으면 등록된 새 항목을 비운다(오류 안내가 떠 있으면 저장되지 않은 것이다)
  useEffect(() => {
    const done = (e: Event) => {
      if ((e as CustomEvent<HTMLFormElement>).detail.getAttribute("id") !== form) return;
      if (!document.querySelector('[data-flash="error"]:not([hidden])'))
        setRows((r) => {
          r.forEach((id) => gone.current.add(id));
          return [];
        });
    };
    window.addEventListener(SENT, done);
    return () => window.removeEventListener(SENT, done);
  }, [form]);

  // 저장되지 않고 돌아왔으면 적던 새 항목을 내용까지 다시 만든다(lib/rowKeep.ts). 몇 개인지도 적어 둔 항목이 정한다.
  // 저장됐는지 서버가 뒤늦게 답하면 그때 채운다. 자리(30개)가 모자라거나 이 화면에서 뜻이 달라지는 것은 표 아래 알림에 남는다
  const refill = useRef(new Map<number, KeptNew>());
  const on = useRef(false);
  const run = useCallback(() => {
      if (on.current) return;
      on.current = true;
      const news = takeNews(MAX - count.current, adjustOnly);
      on.current = false;
      if (!news.length) return;
      const ids = news.map((k) => {
        const id = next.current++;
        refill.current.set(id, k);
        return id;
      });
      count.current += ids.length;
      setRows((r) => [...r, ...ids]);
  }, [adjustOnly]);
  useEffect(() => watchLeft(run), [run]);
  // 처음 열릴 때와, 항목이 빠져 자리가 날 때마다 남은 것을 채운다
  useEffect(() => {
    if (rows.length < MAX) (unnotify(FULL), run());
  }, [rows.length, run]);

  useEffect(() => {
    if (focus.current) {
      focus.current = false;
      last.current?.scrollIntoView({ block: "nearest" });
      last.current?.querySelector<HTMLSelectElement>("select")?.focus();
    }
    if (refocus.current) {
      refocus.current = false;
      if (document.activeElement === document.body) {
        // 한 번에 찾으면 문서에서 앞에 있는 「항목 추가」가 늘 이긴다
        const to = document.querySelector<HTMLElement>("tr.new-row select") ?? document.querySelector<HTMLElement>("[data-add-row]");
        to?.focus({ preventScroll: true });
      }
    }
    // 새 줄이 생기거나(되살림) 빠지면 저장하지 않은 줄을 다시 센다(InputGuard)
    window.dispatchEvent(new CustomEvent(ROWS, { detail: form }));
  }, [rows, form]);

  return (
    <>
      {rows.map((id, i) => (
        <NewRow key={id} init={refill.current.get(id)} row={rowName(i, "새 ")} form={form} pro={pro} adjustOnly={adjustOnly} trRef={i === rows.length - 1 ? last : undefined}
          isGone={() => gone.current.has(id)} onGone={() => {
            gone.current.add(id);
            refocus.current = true;
            setRows((r) => r.filter((x) => x !== id));
          }} />
      ))}
    </>
  );
}

function NewRow({ init, row, form: f, pro, adjustOnly, trRef, isGone, onGone }: { init?: KeptNew; row: string; form: string; pro: number; adjustOnly: boolean; trRef?: React.Ref<HTMLTableRowElement>; isGone: () => boolean; onGone: () => void }) {
  const cates = useContext(Cates);
  const [v, setV] = useState<Vals>(init?.vals ?? BLANK);
  /** 이 항목의 표. 「등록」과 「일괄 저장」이 함께 보낸다. 저장되지 않은 것이 확인되면(서버가 그 표를 취소했다) 새로 만든다 */
  const [once, setOnce] = useState(() => init?.once ?? newUuid());
  const [busy, start] = useTransition();
  const touched = itemTouched(v, adjustOnly);
  /** 등록하면 조정 항목이 되나. 등록·되살리기가 같은 값을 쓴다 */
  const adj = adjustOnly || v.adj || n(v.exe, true) < 0;
  const draft: KeptNew = { vals: v, once, name: v.c1 && v.c1 !== ETC1 ? cates.c1.find((c) => c.cate_num === v.c1)?.cate_title ?? "" : "", adj, adjustOnly };
  useRowKeep(f, () => (touched && !isGone() ? { fresh: draft } : null), () => {});

  const set = (k: Exclude<keyof Vals, "c1">) => (s: string) => setV((o) => ({ ...o, [k]: s }));
  const text = (k: "t1" | "t2" | "company" | "remark") => (e: React.ChangeEvent<HTMLInputElement>) => set(k)(e.target.value);

  const save = () => {
    const s = sendRow(once, { once }); // 이 화면에서 저장은 한 번에 하나만 보낸다
    if (!s) return;
    notify(null);
    const name = [draft.name || v.t1, v.t2].filter((x) => x.trim()).join(" ") || row;
    start(async () => {
      const r = await sendOne(s, "등록", () => addLineRow({
        pro_num: pro, once,
        cate1: String(v.c1), cate1_text: v.t1, cate2_text: v.t2,
        price: v.price, qty: v.qty, days: v.days, execute: v.exe, company: v.company, remark: v.remark,
        adjust: adj ? "Y" : "",
      }));
      if (r.ok) window.dispatchEvent(new Event("p8:saved")); // 화면에 남아 있던 이전 안내(「삭제했습니다」·빨간 오류)를 치운다
      const how = "how" in r ? r.how : undefined;
      if (how === "not") setOnce(newUuid());
      if (r.ok || how === "old") onGone(); // 등록된 항목은 화면을 다시 불러오면 위 줄들 사이에 나타난다. 다른 항목에 적던 내용은 남는다
      s.done();
      if (how === "old") keepOld(draft);
      notify({ ok: r.ok, msg: r.msg, name });
      if (r.ok || how === "old") refreshTable();
    });
  };

  const { expect, benefit } = previewAmounts({ price: v.price, qty: v.qty, days: v.days, execute: v.exe });
  const etc1 = v.c1 === ETC1;
  return (
    <tr ref={trRef} className="new-row" data-keep-own="">
      <td className="c">
        <input type="hidden" form={f} name="n_once" value={once} />
      </td>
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
      <td><input className="cell in" form={f} name="n_company" value={v.company} onChange={text("company")} list="partner-names" maxLength={500} aria-label={rowLabel(row, "업체명")} /></td>
      <td>
        <AdjustRemark form={f} prefix="n" label={row} remark={v.remark} onRemark={set("remark")} adj={v.adj} onAdj={(b) => setV((o) => ({ ...o, adj: b }))}
          negative={n(v.exe, true) < 0} fixed={adjustOnly} />
      </td>
      <td className="row-actions">
        <button type="button" className={`btn small row-save${touched ? " primary" : ""}`} onClick={save} data-unsaved={touched ? f : undefined} title="이 항목만 바로 등록합니다" aria-label={rowLabel(row, "등록")}>
          {busy ? "등록 중" : "등록"}
        </button>
        <button type="button" className="btn small" onClick={onGone} aria-label={rowLabel(row, "빼기")}>빼기</button>
      </td>
      <td />
    </tr>
  );
}
