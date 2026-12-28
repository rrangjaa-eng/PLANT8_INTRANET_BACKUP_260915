"use client";
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, useTransition } from "react";
import { fmtAmount } from "@/lib/money";
import { movedAway, reloadIfOld } from "./FormKeeper";
import { useRouter } from "next/navigation";
import { FORM_SAVED, useKeepGroup } from "./keepGroup";
import { listen } from "./formDom";
import { addLineRow } from "@/app/(app)/projects/lineActions";
import { previewAmounts } from "./AmountFields";
import { AmountInput } from "./AmountInput";
import { GoneOption } from "./GoneOption";
import { Toast } from "./Toast";
import { AdjustRemark, Cates, LineBoard, useFormBusy } from "./LineCells";
import { BLANK, cate1Of, isAdjust, newLineTouched, tellRow, type Vals } from "@/lib/lineMerge";
import { NEW_LINE_MAX as MAX } from "@/lib/rules";
import { CATE1_ETC as ETC1 } from "@/lib/cateRules";
import { rowLabel, rowName } from "@/lib/form";
import { newOnceToken as uuid } from "@/lib/onceToken";

const ADD = "p8:addrow";
const FULL = `새 항목은 한 번에 ${MAX}개까지 추가할 수 있습니다. 「일괄 저장」으로 등록한 뒤 다시 추가해 주세요.`;

/**
 * 「줄 추가」 단추: 페이먼트 표 맨 아래에 빈 줄을 하나 더한다 (표 밖 어디에 두어도 된다).
 * 「일괄 저장」(form)이 가 있는 동안은 표의 칸(LineBody)과 함께 잠근다: 그때 더한 줄은 보낸 저장에 들지 않아, 저장이 거절되면 되채운 줄로 바뀌며 사라졌다(5차 검토 7)
 */
export function AddRowButton({ form, children = "항목 추가" }: { form: string; children?: React.ReactNode }) {
  const busy = useFormBusy(form);
  return <button type="button" className="btn" disabled={busy} onClick={() => window.dispatchEvent(new Event(ADD))}>{children}</button>;
}

/**
 * 두 번 등록 막기: 새 줄마다 한 번용 표(once)를 하나 갖고, 그 줄이 등록되거나 빠질 때까지 바꾸지 않는다. 줄의 「등록」과 「일괄 저장」이 같은 표를 보내 서버(action.claimRow)가 한 번만 받는다.
 * 예전엔 값을 고치면 새 표를 써서, 응답만 끊긴 줄(서버는 이미 등록)을 고쳐 다시 보내면 같은 항목이 두 줄이 됐다(4차 검토 2).
 * 보낸 뒤에 고쳤는지는 화면이 짐작하지 않는다: 서버가 첫 전송의 내용과 견줘(action.claimRow) 다르면 고친 값을 말없이 버리지 않고 알린다(5차 검토 57).
 * fixed: 승인으로 잠긴 프로젝트에서 시작한 줄이라 「조정」이 켜진 채 고정된다. 잠기기 전에 적은 일반 항목은 잠긴 뒤에도 고른 그대로 두고,
 * 조정 항목으로 넣을지는 직접 고르게 한다: 예전엔 저절로 켜져 지급할 항목이 지급 없는 조정 항목으로 등록됐다(5차 검토 21).
 * 저장이 거절되거나 로그인이 풀렸다 돌아와도 함께 되돌려 받는다.
 */
type Kept = { v: Vals; once: string; fixed?: boolean };
/**
 * 줄의 「등록」으로 이미 등록된 표. 「등록」이 가 있는 동안 「일괄 저장」이 거절돼 돌아오면, 등록된 줄까지 되채워 새 줄로 다시 서 있었다(4차 검토 3).
 * 되채울 때 빼고, 이미 되채운 뒤에 답이 왔으면 그 표의 줄을 찾아 뺀다(되채운 줄은 새로 선 줄이라 보낸 줄의 부품과 다르다).
 */
const registered = new Set<string>();
const ROW_DONE = "p8:rowdone";

/**
 * 페이먼트 표 안에서 새 줄을 적는다 (아래 따로 둔 등록 칸이 아니라 등록된 줄들이 있는 표에 줄을 더한다).
 * 줄의 「등록」은 그 줄만 바로 등록하고, 표 바깥의 「일괄 저장」은 고친 줄 저장과 함께 새 줄을 모두 등록한다(칸은 form 속성으로 그 폼에 속한다).
 * 아무것도 적지 않은 새 줄은 등록하지 않는다.
 */
/** adjustOnly: 관리팀·대표 승인으로 잠긴 프로젝트에 관리팀이 더하는 줄. 조정 줄만 더할 수 있어 「조정」이 켜진 채 고정된다 */
export function NewLineRows({ form, pro, adjustOnly = false }: { form: string; pro: number; adjustOnly?: boolean }) {
  // init: 되돌려 받은 줄의 처음 값(없으면 빈 줄)
  const [rows, setRows] = useState<{ id: number; init?: Kept }[]>([]);
  /** 줄마다 지금 적힌 값과 표 (NewRow 가 적는다) */
  const typed = useRef(new Map<number, Kept>());
  /** 「일괄 저장」으로 보낸 줄들 */
  const gone = useRef(new Set<number>());
  // 30줄이 찬 뒤 「줄 추가」를 누른 횟수: 0 이면 안내가 없다. 다시 누르면 숫자가 바뀌어 안내 시간이 새로 시작된다
  const [full, setFull] = useState(0);
  const count = useRef(0);
  count.current = rows.length;
  const next = useRef(0);
  const focus = useRef(false);
  const last = useRef<HTMLTableRowElement>(null);

  useEffect(() => {
    const add = () => {
      if (count.current >= MAX) return setFull((k) => k + 1);
      focus.current = true;
      const id = next.current++;
      setRows((r) => (r.length >= MAX ? r : [...r, { id }]));
    };
    window.addEventListener(ADD, add);
    return () => window.removeEventListener(ADD, add);
  }, []);

  // 「일괄 저장」이 끝나면 그때 보낸 새 줄만 뺀다(보낸 뒤 더한 줄은 저장되지 않았다). 다른 단추(줄 삭제 등)의 완료 안내에는 빼지 않는다
  useEffect(() => {
    const sending = (e: Event) => {
      if ((e.target as Element).getAttribute("id") === form) gone.current = new Set(typed.current.keys());
    };
    const done = (e: Event) => {
      if ((e as CustomEvent<HTMLFormElement>).detail.getAttribute("id") === form) setRows((r) => r.filter((x) => !gone.current.has(x.id)));
    };
    return listen([[window, "submit", sending, true], [window, FORM_SAVED, done]]);
  }, [form]);

  useEffect(() => {
    const drop = (e: Event) => {
      const tok = (e as CustomEvent<string>).detail;
      setRows((r) => r.filter((x) => typed.current.get(x.id)?.once !== tok));
    };
    return listen([[window, ROW_DONE, drop]]);
  }, []);

  const cates = useContext(Cates);
  const cateName = (c: number) => cates.c1.find((x) => x.cate_num === c)?.cate_title;
  /** 지금 적혀 있는 새 줄들 */
  const listed = () => rows.flatMap((r) => typed.current.get(r.id) ?? []).filter((k) => !registered.has(k.once));
  const tellAll = () => listed().filter((k) => newLineTouched(k.v)).map((k) => tellRow("새로 적던", BLANK, k.v, cateName)).join(" / ");

  // 저장이 거절되거나 로그인이 풀렸다 돌아오면 적던 새 줄을 통째로 다시 만든다(줄 수·「조정」까지)
  useKeepGroup({
    key: "new-lines",
    form: () => document.getElementById(form) as HTMLFormElement | null,
    get: () => (listed().some((k) => newLineTouched(k.v)) ? { orig: [], mine: listed() } : null),
    put: (_orig, mine) => {
      const base = next.current;
      const back = (mine as Kept[]).filter((k) => !registered.has(k.once));
      // 맡긴 뒤에 더해 적은 줄은 그대로 둔다(같은 표의 줄은 맡긴 것으로)
      const more = listed().filter((k) => newLineTouched(k.v) && !back.some((x) => x.once === k.once));
      const list = [...back, ...more].slice(0, MAX);
      next.current += list.length;
      setRows(list.map((init, k) => ({ id: base + k, init })));
      return list.some((x) => newLineTouched(x.v));
    },
    tell: tellAll,
  });

  // 한도 안내는 12초 뒤, 또는 줄이 빠지거나 등록되어 30줄 아래로 내려가면 치운다
  const room = rows.length < MAX;
  useEffect(() => {
    if (!full) return;
    if (room) return setFull(0);
    const t = setTimeout(() => setFull(0), 12000);
    return () => clearTimeout(t);
  }, [full, room]);

  useEffect(() => {
    if (focus.current) {
      focus.current = false;
      last.current?.scrollIntoView({ block: "nearest" });
      last.current?.querySelector<HTMLSelectElement>("select")?.focus();
    }
    // 새 줄이 등록되거나 빠져 저장하지 않은 줄이 남지 않으면 「떠날까요?」 물음(InputGuard)을 푼다
    window.dispatchEvent(new CustomEvent("p8:rowclean", { detail: form }));
  }, [rows, form]);

  return (
    <>
      {rows.map(({ id, init }, i) => (
        <NewRow key={id} init={init} onVals={(x) => typed.current.set(id, x)} row={rowName(i, "새 ")} form={form} pro={pro} adjustOnly={adjustOnly} trRef={i === rows.length - 1 ? last : undefined} onGone={() => { typed.current.delete(id); setRows((r) => r.filter((x) => x.id !== id)); }} />
      ))}
      {full > 0 && <Toast tone="error" onClose={() => setFull(0)}>{FULL}</Toast>}
    </>
  );
}

function NewRow({ row, init, onVals, form: f, pro, adjustOnly, trRef, onGone }: { row: string; init?: Kept; onVals: (v: Kept) => void; form: string; pro: number; adjustOnly: boolean; trRef?: React.Ref<HTMLTableRowElement>; onGone: () => void }) {
  const router = useRouter();
  const cates = useContext(Cates);
  const [kept, setKept] = useState<Kept>(() => init ?? { v: { ...BLANK, adj: adjustOnly }, once: uuid(), fixed: adjustOnly });
  const { v } = kept;
  const setV = (fn: (o: Vals) => Vals) => setKept((k) => ({ ...k, v: fn(k.v) }));
  const tell = useRef(onVals);
  useLayoutEffect(() => { tell.current(kept); }, [kept]);
  const { said, say, show } = useContext(LineBoard);
  const tok = kept.once;
  const setNote = useCallback((msg: string | null, ok = false) => say(`new:${tok}`, msg === null ? null : ok ? { ok, msg } : { ok, msg, row }), [say, tok, row]);
  // 앞 항목을 빼거나 등록하면 차례가 바뀐다: 떠 있는 안내의 이름도 따라간다
  const bad = said.get(`new:${tok}`);
  useEffect(() => { if (bad?.row && bad.row !== row) setNote(bad.msg); }, [bad, row, setNote]);
  const [busy, start] = useTransition();
  const touched = newLineTouched(v);

  const set = (k: Exclude<keyof Vals, "c1" | "n1" | "adj">) => (s: string) => setV((o) => ({ ...o, [k]: s }));
  const text = (k: "t1" | "t2" | "company" | "remark") => (e: React.ChangeEvent<HTMLInputElement>) => set(k)(e.target.value);

  /**
   * 이 줄만 바로 등록한다. 가 있는 동안은 이 줄의 칸을 만지지 못하게 한다(tr 의 inert. 「일괄 저장」 때 LineBody 와 같은 까닭):
   * 그때 고친 값은 보낸 등록에 들지 않았는데 등록이 끝나면 줄이 빠지며 사라졌다(3차 검토 1). 그사이 누른 「일괄 저장」도 같은 표를 보내므로 서버가 한 번만 받는다.
   */
  const save = () => {
    if (busy) return;
    start(async () => {
      let r;
      try {
        r = await addLineRow({
          pro_num: pro, once: tok,
          cate1: String(v.c1), cate1_text: v.t1, cate2_text: v.t2,
          price: v.price, qty: v.qty, days: v.days, execute: v.exe, company: v.company, remark: v.remark,
          adjust: isAdjust(v) ? "Y" : "",
        });
      } catch (e) {
        if (reloadIfOld(e)) return;
        if (movedAway(e)) return; // 로그인 화면이나 목록으로 옮겨 가는 중: 적던 것은 FormKeeper 가 되채우거나 알린다
        // 응답만 끊겼을 수 있다(서버는 이미 등록). 같은 표를 그대로 두어 다시 눌러도 두 번 등록되지 않게 한다
        setNote("응답을 받지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요. 이미 등록됐으면 한 번만 들어갑니다.");
        return;
      }
      if (r.ok) {
        // 화면에 남아 있던 이전 안내(「삭제했습니다」·빨간 오류)를 치운다
        window.dispatchEvent(new Event("p8:saved"));
        setNote(r.msg, true); // 팀장 승인이 풀렸으면 그 말도 함께 온다
        registered.add(tok);
        window.dispatchEvent(new CustomEvent<string>(ROW_DONE, { detail: tok })); // 등록된 항목은 화면을 다시 불러오면 위 줄들 사이에 나타난다. 다른 항목에 적던 내용은 남는다
        router.refresh();
      } else {
        setNote(r.msg); // 저장이 되돌려지면 표도 되돌아가 같은 표로 다시 등록할 수 있다
        if (r.line) show(r.line); // 앞서 보낸 것이 이미 등록돼 있다: 검색 조건에 맞지 않아도 위 표에 그 항목을 보인다
        if (r.stale) router.refresh();
      }
    });
  };

  const { expect, benefit } = previewAmounts({ price: v.price, qty: v.qty, days: v.days, execute: v.exe });
  const etc1 = v.c1 === ETC1;
  return (
    <tr ref={trRef} className="new-row" data-keep-own="" aria-busy={busy || undefined} inert={busy}>
      <td className="c"><input type="hidden" form={f} name="n_once" value={kept.once} /></td>
      <td className="pick">
        <select className="cell in" form={f} name="n_cate1" value={v.c1} aria-label={rowLabel(row, "대분류")} onChange={(e) => setV((o) => ({ ...o, c1: Number(e.target.value), n1: e.target.selectedOptions[0]?.text, t1: "", t2: "" }))}>
          <option value={0}>대분류 선택</option>
          {v.c1 > 0 && <GoneOption value={v.c1} list={cates.c1.map((c) => c.cate_num)} name={cate1Of(v)} />}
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
          negative={isAdjust({ ...v, adj: false })} fixed={adjustOnly && !!kept.fixed} />
      </td>
      <td className="row-actions">
        <button type="button" className={`btn small row-save${touched ? " primary" : ""}`} onClick={save} disabled={busy} data-unsaved={touched ? f : undefined} title="이 항목만 바로 등록합니다" aria-label={rowLabel(row, "등록")}>
          {busy ? "등록 중" : "등록"}
        </button>
        <button type="button" className="btn small" onClick={() => { setNote(null); onGone(); }} disabled={busy} aria-label={rowLabel(row, "빼기")}>빼기</button>
      </td>
      <td />
    </tr>
  );
}
