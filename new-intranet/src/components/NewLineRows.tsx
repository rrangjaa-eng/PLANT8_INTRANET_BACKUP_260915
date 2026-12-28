"use client";
import { useContext, useEffect, useLayoutEffect, useRef, useState, useTransition } from "react";
import { fmtAmount } from "@/lib/money";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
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
import { newOnceToken } from "@/lib/onceToken";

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
  // 30줄이 찬 뒤 「줄 추가」를 누른 횟수: 0 이면 안내가 없다. 다시 누르면 숫자가 바뀌어 안내 시간이 새로 시작된다
  const [full, setFull] = useState(0);
  /** 등록한 결과 안내. 등록된 새 줄은 사라지므로 줄 안이 아니라 여기서 보인다(「팀장 승인이 풀렸습니다」 등을 놓치지 않게) */
  const [said, setSaid] = useState("");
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

  // 다음 단추를 누르면 치운다: 다른 항목의 저장 안내·오류가 같은 자리에 떠서, 남겨 두면 그것을 가린다
  useEffect(() => {
    if (!said) return;
    const off = (e: Event) => (e.target as Element).closest?.("button") && setSaid("");
    document.addEventListener("click", off);
    return () => document.removeEventListener("click", off);
  }, [said]);

  return (
    <>
      {rows.map(({ id, init }, i) => (
        <NewRow key={id} init={init} onVals={(x) => (x ? typed.current.set(id, x) : typed.current.delete(id))} row={rowName(i, "새 ")} form={form} pro={pro} adjustOnly={adjustOnly} trRef={i === rows.length - 1 ? last : undefined} onGone={(msg) => { if (msg) setSaid(msg); setRows((r) => r.filter((x) => x.id !== id)); }}>
          {/* 줄 저장 안내와 같은 자리(화면 아래 가운데)에 띄운다. 30줄이 찼을 때만 나오므로 마지막 새 줄은 언제나 있다 */}
          {full > 0 && i === rows.length - 1 && (
            <span className="row-toast flash error" role="alert">
              {FULL}
              <button type="button" className="row-toast-x" onClick={() => setFull(0)} aria-label="안내 닫기">×</button>
            </span>
          )}
        </NewRow>
      ))}
      {said && createPortal(
        <span className="row-toast flash msg" role="status">
          {said}
          <button type="button" className="row-toast-x" onClick={() => setSaid("")} aria-label="안내 닫기">×</button>
        </span>, document.body)}
    </>
  );
}

function NewRow({ row, init, onVals, form: f, pro, adjustOnly, trRef, onGone, children }: { row: string; init?: Vals; onVals: (v: Vals | null) => void; form: string; pro: number; adjustOnly: boolean; trRef?: React.Ref<HTMLTableRowElement>; onGone: (msg?: string) => void; children?: React.ReactNode }) {
  const router = useRouter();
  const cates = useContext(Cates);
  const [v, setV] = useState<Vals>(init ?? BLANK);
  const tell = useRef(onVals);
  useLayoutEffect(() => { tell.current(v); }, [v]);
  useLayoutEffect(() => () => tell.current(null), []);
  const [once, setOnce] = useState(newOnceToken);
  /** 이 표(once)로 마지막에 보낸 값. 응답이 끊긴 뒤 값을 고쳐 다시 보내면 새 표를 쓴다(같은 표면 고친 값이 「이미 등록」으로 버려진다) */
  const [sent, setSent] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const touched = touchedOf(v);

  const set = (k: Exclude<keyof Vals, "c1">) => (s: string) => setV((o) => ({ ...o, [k]: s }));
  const text = (k: "t1" | "t2" | "company" | "remark") => (e: React.ChangeEvent<HTMLInputElement>) => set(k)(e.target.value);

  const save = () => {
    if (busy) return;
    const key = JSON.stringify(v);
    const tok = sent !== null && sent !== key ? newOnceToken() : once;
    if (tok !== once) setOnce(tok);
    setSent(key);
    start(async () => {
      let r;
      try {
        r = await addLineRow({
          pro_num: pro, once: tok,
          cate1: String(v.c1), cate1_text: v.t1, cate2_text: v.t2,
          price: v.price, qty: v.qty, days: v.days, execute: v.exe, company: v.company, remark: v.remark,
          adjust: adjustOnly || v.adj || n(v.exe, true) < 0 ? "Y" : "",
        });
      } catch {
        // 응답만 끊겼을 수 있다(서버는 이미 등록). 같은 표를 그대로 두어 다시 눌러도 두 번 등록되지 않게 한다
        setNote("응답을 받지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요. 이미 등록됐으면 한 번만 들어갑니다.");
        return;
      }
      if (!r) return; // 로그인이 풀려 로그인 화면으로 옮겨 가는 중
      if (r.ok) {
        // 화면에 남아 있던 이전 안내(「삭제했습니다」·빨간 오류)를 치운다
        window.dispatchEvent(new Event("p8:saved"));
        onGone(r.msg); // 등록된 항목은 화면을 다시 불러오면 위 줄들 사이에 나타난다. 다른 항목에 적던 내용은 남는다
        router.refresh();
      } else {
        setNote(r.msg);
        setOnce(newOnceToken());
        setSent(null);
      }
    });
  };

  const { expect, benefit } = previewAmounts({ price: v.price, qty: v.qty, days: v.days, execute: v.exe });
  const etc1 = v.c1 === ETC1;
  return (
    <tr ref={trRef} className="new-row" data-keep-own="">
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
        <button type="button" className={`btn small row-save${touched ? " primary" : ""}`} onClick={save} disabled={busy} data-unsaved={touched ? f : undefined} title="이 항목만 바로 등록합니다" aria-label={rowLabel(row, "등록")}>
          {busy ? "등록 중" : "등록"}
        </button>
        <button type="button" className="btn small" onClick={() => onGone()} disabled={busy} aria-label={rowLabel(row, "빼기")}>빼기</button>
        {note && (
          <span className="row-toast flash error" role="alert">
            {note}
            <button type="button" className="row-toast-x" onClick={() => setNote(null)} aria-label="안내 닫기">×</button>
          </span>
        )}
        {children}
      </td>
      <td />
    </tr>
  );
}
