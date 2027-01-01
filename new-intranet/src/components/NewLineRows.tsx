"use client";
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { FORM_SAVED, useKeepGroup } from "./keepGroup";
import { listen } from "./formDom";
import { addLineRow } from "@/app/(app)/projects/lineActions";
import { Cates, EntryCells } from "./EntryCells";
import { useLineDiff } from "./LineTotal";
import { hush, renameToast, tell, useRowAct } from "./RowToasts";
import { useUnsavedRow } from "./unsavedRows";
import { ADD_ROW as ADD, LineBoard, useFormBusy, type AddRows } from "./LineCells";
import { BLANK, isAdjust, newLineTouched, tellRow, type Vals } from "@/lib/lineMerge";
import { saveLabel } from "@/lib/canDo";
import { NEW_LINE_MAX as MAX, previewAmounts } from "@/lib/rules";
import { rowLabel, rowName } from "@/lib/form";
import { newOnceToken as uuid } from "@/lib/onceToken";

const FULL = `새 항목은 한 번에 ${MAX}개까지 추가할 수 있습니다. 「일괄 저장」으로 등록한 뒤 다시 추가해 주세요.`;

/**
 * 「줄 추가」 단추: 페이먼트 표 맨 아래에 빈 줄을 하나 더한다 (표 밖 어디에 두어도 된다).
 * 「일괄 저장」(form)이 가 있는 동안은 표의 칸(LineBody)과 함께 잠근다: 그때 더한 줄은 보낸 저장에 들지 않아, 저장이 거절되면 되채운 줄로 바뀌며 사라졌다(5차 검토 7)
 */
export function AddRowButton({ form, children = "항목 추가" }: { form: string; children?: React.ReactNode }) {
  const busy = useFormBusy(form);
  return <button type="button" className="btn primary add" disabled={busy} onClick={() => window.dispatchEvent(new Event(ADD))}>{children}</button>;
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
/** 줄의 「등록」을 보냈는데 답이 끊긴 표. 그 줄을 「제외」하면 「일괄 저장」이 표(n_gone)를 함께 보내, 이미 등록돼 남아 있으면 서버가 알린다(action.leftRows) */
const lost = new Set<string>();

/**
 * 페이먼트 표 안에서 새 줄을 적는다 (아래 따로 둔 등록 칸이 아니라 등록된 줄들이 있는 표에 줄을 더한다).
 * 줄의 「등록」은 그 줄만 바로 등록하고, 표 바깥의 「일괄 저장」은 고친 줄 저장과 함께 새 줄을 모두 등록한다(칸은 form 속성으로 그 폼에 속한다).
 * 아무것도 적지 않은 새 줄은 등록하지 않는다.
 */
/** adjustOnly: 관리팀·대표 승인으로 잠긴 프로젝트에 관리팀이 더하는 줄. 조정 줄만 더할 수 있어 「조정」이 켜진 채 고정된다 */
export function NewLineRows({ form, pro, adjustOnly = false, reopens }: { form: string; pro: number; adjustOnly?: boolean; reopens?: boolean }) {
  // init: 되돌려 받은 줄의 처음 값(없으면 빈 줄)
  const [rows, setRows] = useState<{ id: number; init?: Kept }[]>([]);
  /** 줄마다 지금 적힌 값과 표 (NewRow 가 적는다) */
  const typed = useRef(new Map<number, Kept>());
  /** 「일괄 저장」으로 보낸 줄들 */
  const gone = useRef(new Set<number>());
  /** 답이 끊긴 채 제외한 줄의 표 */
  const [left, setLeft] = useState<string[]>([]);
  const count = useRef(0);
  count.current = rows.length;
  const next = useRef(0);
  const focus = useRef(false);
  const last = useRef<HTMLTableRowElement>(null);

  useEffect(() => {
    const add = (e: Event) => {
      // 여러 칸 붙여 넣기(LineBody)가 모자라는 항목을 더한다: 한도까지만 받고 받은 수를 알려 준다
      const paste = (e as CustomEvent<AddRows | null>).detail;
      if (paste) {
        const list = paste.rows.slice(0, Math.max(0, MAX - count.current)), base = next.current;
        paste.took = list.length;
        next.current += list.length;
        return setRows((r) => [...r, ...list.map((v, k) => ({ id: base + k, init: { v: { ...v, adj: adjustOnly }, once: uuid(), fixed: adjustOnly } }))]);
      }
      if (count.current >= MAX) return tell({ ok: false, msg: FULL });
      focus.current = true;
      const id = next.current++;
      setRows((r) => (r.length >= MAX ? r : [...r, { id }]));
    };
    window.addEventListener(ADD, add);
    return () => window.removeEventListener(ADD, add);
  }, [adjustOnly]);

  // 「일괄 저장」이 끝나면 그때 보낸 새 줄만 뺀다(보낸 뒤 더한 줄은 저장되지 않았다). 다른 단추(줄 삭제 등)의 완료 안내에는 빼지 않는다
  useEffect(() => {
    const sending = (e: Event) => {
      if ((e.target as Element).getAttribute("id") === form) gone.current = new Set(typed.current.keys());
    };
    const done = (e: Event) => {
      if ((e as CustomEvent<HTMLFormElement>).detail.getAttribute("id") !== form) return;
      setRows((r) => r.filter((x) => !gone.current.has(x.id)));
      setLeft([]);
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
  const tellAll = () => listed().filter((k) => newLineTouched(k.v)).map((k) => tellRow("새로 입력하던", BLANK, k.v, cateName)).join(" / ");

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
      const list = [...back, ...more]; // 한도(MAX)를 넘어도 자르지 않는다: 자르면 말없이 사라진다. 더 추가하거나 저장할 때 알린다
      next.current += list.length;
      setRows(list.map((init, k) => ({ id: base + k, init })));
      return list.some((x) => newLineTouched(x.v));
    },
    tell: tellAll,
  });

  // 줄이 빠지거나 등록되어 한도 아래로 내려가면 한도 안내를 치운다
  const room = rows.length < MAX;
  useEffect(() => { if (room) hush(FULL); }, [room]);

  useEffect(() => {
    if (focus.current) {
      focus.current = false;
      last.current?.scrollIntoView({ block: "nearest" });
      last.current?.querySelector<HTMLSelectElement>("select")?.focus();
    }
    // 새 줄이 등록되거나 빠져 저장하지 않은 줄이 남지 않으면 「떠날까요?」 물음(InputGuard)을 푼다
    window.dispatchEvent(new CustomEvent("p8:rowclean", { detail: form }));
  }, [rows, form]);

  return <>{rows.map(({ id, init }, i) => (
    <NewRow key={id} init={init} onVals={(x) => typed.current.set(id, x)} row={rowName(i, "새 ")} form={form} pro={pro} adjustOnly={adjustOnly} reopens={reopens}
      trRef={i === rows.length - 1 ? last : undefined} onGone={() => {
        const tok = typed.current.get(id)?.once;
        if (tok && lost.delete(tok)) setLeft((l) => [...l, tok]);
        typed.current.delete(id);
        setRows((r) => r.filter((x) => x.id !== id));
      }} />
  ))}{left.length > 0 && <tr hidden><td>{left.map((t) => <input key={t} type="hidden" form={form} name="n_gone" value={t} />)}</td></tr>}</>;
}

function NewRow({ row, init, onVals, form: f, pro, adjustOnly, reopens, trRef, onGone }: { row: string; init?: Kept; onVals: (v: Kept) => void; form: string; pro: number; adjustOnly: boolean; reopens?: boolean; trRef?: React.Ref<HTMLTableRowElement>; onGone: () => void }) {
  const [kept, setKept] = useState<Kept>(() => init ?? { v: { ...BLANK, adj: adjustOnly }, once: uuid(), fixed: adjustOnly });
  const { v } = kept;
  const setV = (fn: (o: Vals) => Vals) => setKept((k) => ({ ...k, v: fn(k.v) }));
  const put = useRef(onVals);
  useLayoutEffect(() => { put.current(kept); }, [kept]);
  const { show } = useContext(LineBoard);
  const tok = kept.once;
  const { busy, run } = useRowAct();
  // 어느 새 항목의 거절인지 안내 앞에 적는다. 앞 항목을 빼거나 등록하면 차례가 바뀌므로 떠 있는 안내의 이름도 따라가고, 이 항목이 빠지면 그 거절도 치운다
  const who = `${row} 항목: `, named = useRef(who);
  useEffect(() => { if (named.current !== who) { renameToast(named.current, who); named.current = who; } }, [who]);
  // 잠갔던 줄이 거절로 풀리면 초점을 누른 단추로 되돌린다(다른 칸으로 옮겨 가 있으면 그대로)
  const btn = useRef<HTMLButtonElement>(null), sent = useRef(false);
  useEffect(() => {
    if (busy) sent.current = true;
    else if (sent.current) {
      sent.current = false;
      if (document.activeElement === document.body) btn.current?.focus({ preventScroll: true });
    }
  }, [busy]);
  const touched = newLineTouched(v);
  useUnsavedRow(touched);

  /**
   * 이 줄만 바로 등록한다. 가 있는 동안은 이 줄의 칸을 만지지 못하게 한다(tr 의 inert. 「일괄 저장」 때 LineBody 와 같은 까닭):
   * 그때 고친 값은 보낸 등록에 들지 않았는데 등록이 끝나면 줄이 빠지며 사라졌다(3차 검토 1). 그사이 누른 「일괄 저장」도 같은 표를 보내므로 서버가 한 번만 받는다.
   */
  const save = () => {
    // 응답만 끊겼을 수 있다(서버는 이미 등록). 같은 표를 그대로 두어 다시 눌러도 두 번 등록되지 않게 한다
    run(() => addLineRow({
      pro_num: pro, once: tok,
      cate1: String(v.c1), cate1_text: v.t1, cate2_text: v.t2,
      price: v.price, qty: v.qty, days: v.days, execute: v.exe, company: v.company, remark: v.remark,
      adjust: isAdjust(v) ? "Y" : "",
    }), {
      job: `line-new:${tok}`,
      who,
      row: () => btn.current?.closest("tr"),
      say: (r) => (r.ok ? r : { ...r, msg: who + r.msg }),
      lost: () => lost.add(tok),
      done: (r) => {
        lost.delete(tok); // 등록됐거나 등록되지 않은 것을 알았다
        if (r.line) show(r.line); // 앞서 보낸 것이 이미 등록돼 있다: 검색 조건에 맞지 않아도 위 표에 그 항목을 보인다
        if (!r.ok) return; // 저장이 되돌려지면 표도 되돌아가 같은 표로 다시 등록할 수 있다
        registered.add(tok);
        window.dispatchEvent(new CustomEvent<string>(ROW_DONE, { detail: tok })); // 등록된 항목은 화면을 다시 불러오면 위 줄들 사이에 나타난다. 다른 항목에 적던 내용은 남는다
      },
    });
  };

  const now = previewAmounts({ price: v.price, qty: v.qty, days: v.days, execute: v.exe });
  useLineDiff(touched ? { expect: now.expect, execute: now.expect - now.benefit } : null);
  return (
    <tr ref={trRef} className="new-row" data-keep-own="" aria-busy={busy || undefined} inert={busy}>
      <td className="m-hide"><input type="hidden" form={f} name="n_once" value={kept.once} /></td>
      <EntryCells v={v} set={setV} pre="n_" row={row} form={f} full adjust={{ fixed: adjustOnly && !!kept.fixed }} />
      <td className="row-actions">
        <button ref={btn} type="button" className={`btn small row-save${touched ? " primary" : ""}`} onClick={save} disabled={busy} data-wait={busy ? "등록 중" : undefined} data-unsaved={touched ? f : undefined} title={saveLabel(!!reopens, "이 항목만 바로 등록합니다")} aria-label={rowLabel(row, saveLabel(!!reopens, "등록"))}>
          등록{reopens && <span className="m-only">(팀장 승인 해제)</span>}
        </button>
        <button type="button" className="btn small" onClick={() => { renameToast(who, null); onGone(); }} disabled={busy} aria-label={rowLabel(row, "제외")}>제외</button>
      </td>
      <td />
    </tr>
  );
}
