"use client";
import { useContext, useEffect, useRef, useState, useTransition } from "react";
import { fmtAmount } from "@/lib/money";
import { useRouter, useSearchParams } from "next/navigation";
import { addLineRow } from "@/app/(app)/projects/lineActions";
import { previewAmounts, typed as n } from "./AmountFields";
import { AmountInput } from "./AmountInput";
import { AdjustRemark, Cates, useRowKeep } from "./LineCells";
import { NEW_LINE_MAX as MAX } from "@/lib/rules";
import { CATE1_ETC as ETC1 } from "@/lib/cateRules";
import { rowLabel, rowName } from "@/lib/form";
import { STALE_MSG, isStaleVersion } from "@/lib/staleVersion";
import { markStaleRows, takeNews, type KeptNew, type Vals } from "@/lib/rowKeep";

const KEEP = "p8newrows";
const ADD = "p8:addrow";
const FULL = `새 항목은 한 번에 ${MAX}개까지 추가할 수 있습니다. 「일괄 저장」으로 등록한 뒤 다시 추가해 주세요.`;
const uuid = () => (typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);

/** 「줄 추가」 단추: 페이먼트 표 맨 아래에 빈 줄을 하나 더한다 (표 밖 어디에 두어도 된다) */
export function AddRowButton({ children = "항목 추가" }: { children?: React.ReactNode }) {
  return <button type="button" className="btn" onClick={() => window.dispatchEvent(new Event(ADD))}>{children}</button>;
}

const BLANK: Vals = { c1: 0, t1: "", t2: "", price: "", qty: "1", days: "1", exe: "", company: "", remark: "", adj: false };
const touchedOf = (v: Vals) => !!(v.c1 || v.t1.trim() || v.t2.trim() || v.price.trim() || v.exe.trim() || v.company.trim() || v.remark.trim());
/** 처음 빈 줄에서 무엇이든 바꿨나. 되살리기는 이것으로 본다: 수량·일·조정만 먼저 고쳐 둔 줄은 등록할 것은 아니어도 적던 것이다 */
const changedOf = (v: Vals) => (Object.keys(BLANK) as (keyof Vals)[]).some((k) => v[k] !== BLANK[k]);

/**
 * 페이먼트 표 안에서 새 줄을 적는다 (아래 따로 둔 등록 칸이 아니라 등록된 줄들이 있는 표에 줄을 더한다).
 * 줄의 「등록」은 그 줄만 바로 등록하고, 표 바깥의 「일괄 저장」은 고친 줄 저장과 함께 새 줄을 모두 등록한다(칸은 form 속성으로 그 폼에 속한다).
 * 아무것도 적지 않은 새 줄은 등록하지 않는다.
 */
/** adjustOnly: 관리팀·대표 승인으로 잠긴 프로젝트에 관리팀이 더하는 줄. 조정 줄만 더할 수 있어 「조정」이 켜진 채 고정된다 */
export function NewLineRows({ form, pro, adjustOnly = false }: { form: string; pro: number; adjustOnly?: boolean }) {
  const [rows, setRows] = useState<number[]>([]);
  // 30줄이 찬 뒤 「줄 추가」를 누른 횟수: 0 이면 안내가 없다. 다시 누르면 숫자가 바뀌어 안내 시간이 새로 시작된다
  const [full, setFull] = useState(0);
  const count = useRef(0);
  count.current = rows.length;
  const next = useRef(0);
  const focus = useRef(false);
  const last = useRef<HTMLTableRowElement>(null);
  const query = useSearchParams().toString();

  useEffect(() => {
    const add = () => {
      if (count.current >= MAX) return setFull((k) => k + 1);
      focus.current = true;
      const id = next.current++;
      setRows((r) => (r.length >= MAX ? r : [...r, id]));
    };
    window.addEventListener(ADD, add);
    return () => window.removeEventListener(ADD, add);
  }, []);

  // 「일괄 저장」 뒤: 저장됐으면 새 줄을 비우고, 오류로 되돌아왔으면 적던 줄 수만큼 다시 만든다 (칸 내용은 FormKeeper 가 채운다)
  useEffect(() => {
    const q = new URLSearchParams(query);
    let kept = 0;
    try {
      kept = Number(sessionStorage.getItem(KEEP) ?? 0);
      if (q.has("msg") || q.has("error")) sessionStorage.removeItem(KEEP);
    } catch {
      /* 저장 공간을 못 쓰는 브라우저에서는 줄 수를 되살리지 못한다 */
    }
    if (q.has("msg")) setRows([]);
    else if (q.has("error") && kept > 0 && kept <= MAX) {
      const base = next.current;
      next.current += MAX;
      setRows((r) => (r.length >= kept ? r : [...r, ...Array.from({ length: kept - r.length }, (_, k) => base + k)]));
    }
  }, [query]);

  // 새 버전이 나와 새로고침했으면 적던 새 줄을 내용까지 다시 만든다(lib/rowKeep.ts). 위 효과보다 뒤에 있어야 주소에 남은 안내(msg)가 지우지 않는다
  const refill = useRef(new Map<number, KeptNew>());
  useEffect(() => {
    const news = takeNews(MAX);
    if (!news.length) return;
    try {
      sessionStorage.removeItem(KEEP);
    } catch {
      /* 위와 같다 */
    }
    const ids = news.map((k) => {
      const id = next.current++;
      refill.current.set(id, k);
      return id;
    });
    setRows((r) => [...r, ...ids]);
  }, []);

  // 「일괄 저장」을 누를 때 새 줄 수를 적어 둔다
  useEffect(() => {
    const onSubmit = (e: Event) => {
      if (!(e.target instanceof HTMLFormElement) || e.target.id !== form) return;
      try {
        if (rows.length) sessionStorage.setItem(KEEP, String(rows.length));
        else sessionStorage.removeItem(KEEP);
      } catch {
        /* 위와 같다 */
      }
    };
    window.addEventListener("submit", onSubmit, true);
    return () => window.removeEventListener("submit", onSubmit, true);
  }, [form, rows.length]);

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
      {rows.map((id, i) => (
        <NewRow key={id} init={refill.current.get(id)} row={rowName(i, "새 ")} form={form} pro={pro} adjustOnly={adjustOnly} trRef={i === rows.length - 1 ? last : undefined} onGone={() => setRows((r) => r.filter((x) => x !== id))}>
          {/* 줄 저장 안내와 같은 자리(화면 아래 가운데)에 띄운다. 30줄이 찼을 때만 나오므로 마지막 새 줄은 언제나 있다 */}
          {full > 0 && i === rows.length - 1 && (
            <span className="row-toast flash error" role="alert">
              {FULL}
              <button type="button" className="row-toast-x" onClick={() => setFull(0)} aria-label="안내 닫기">×</button>
            </span>
          )}
        </NewRow>
      ))}
    </>
  );
}

function NewRow({ init, row, form: f, pro, adjustOnly, trRef, onGone, children }: { init?: KeptNew; row: string; form: string; pro: number; adjustOnly: boolean; trRef?: React.Ref<HTMLTableRowElement>; onGone: () => void; children?: React.ReactNode }) {
  const router = useRouter();
  const cates = useContext(Cates);
  const [v, setV] = useState<Vals>(init?.vals ?? BLANK);
  const [once, setOnce] = useState(() => init?.once ?? uuid());
  /** 이 표(once)로 마지막에 보낸 값. 응답이 끊긴 뒤 값을 고쳐 다시 보내면 새 표를 쓴다(같은 표면 고친 값이 「이미 등록」으로 버려진다) */
  const [sent, setSent] = useState<string | null>(init?.sent ?? null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const touched = touchedOf(v);
  useRowKeep(f, () => (changedOf(v) ? { fresh: { vals: v, once, sent: sent ?? undefined } } : null), () => !!init);

  const set = (k: Exclude<keyof Vals, "c1">) => (s: string) => setV((o) => ({ ...o, [k]: s }));
  const text = (k: "t1" | "t2" | "company" | "remark") => (e: React.ChangeEvent<HTMLInputElement>) => set(k)(e.target.value);

  const save = () => {
    if (busy) return;
    const key = JSON.stringify(v);
    const tok = sent !== null && sent !== key ? uuid() : once;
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
      } catch (e) {
        // 응답만 끊겼을 수 있다(서버는 이미 등록). 같은 표를 그대로 두어 다시 눌러도 두 번 등록되지 않게 한다.
        // 새 버전이 나와 옛 화면의 등록 함수를 서버가 모르면 등록되지 않았다(lib/staleVersion.ts)
        if (isStaleVersion(e)) markStaleRows();
        setNote(isStaleVersion(e) ? STALE_MSG : "응답을 받지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요. 이미 등록됐으면 한 번만 들어갑니다.");
        return;
      }
      if (!r) return; // 로그인이 풀려 로그인 화면으로 옮겨 가는 중
      if (r.ok) {
        // 화면에 남아 있던 이전 안내(「삭제했습니다」·빨간 오류)를 치운다
        window.dispatchEvent(new Event("p8:saved"));
        onGone(); // 등록된 항목은 화면을 다시 불러오면 위 줄들 사이에 나타난다. 다른 항목에 적던 내용은 남는다
        router.refresh();
      } else {
        setNote(r.msg);
        setOnce(uuid());
        setSent(null);
      }
    });
  };

  const { expect, benefit } = previewAmounts({ price: v.price, qty: v.qty, days: v.days, execute: v.exe });
  const etc1 = v.c1 === ETC1;
  return (
    <tr ref={trRef} className="new-row">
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
      <td><input className="cell in" form={f} name="n_company" value={v.company} onChange={text("company")} list="partner-names" maxLength={500} aria-label={rowLabel(row, "업체명")} /></td>
      <td>
        <AdjustRemark form={f} prefix="n" label={row} remark={v.remark} onRemark={set("remark")} adj={v.adj} onAdj={(b) => setV((o) => ({ ...o, adj: b }))}
          negative={n(v.exe, true) < 0} fixed={adjustOnly} />
      </td>
      <td className="row-actions">
        <button type="button" className={`btn small row-save${touched ? " primary" : ""}`} onClick={save} disabled={busy} data-unsaved={touched ? f : undefined} title="이 항목만 바로 등록합니다" aria-label={rowLabel(row, "등록")}>
          {busy ? "등록 중" : "등록"}
        </button>
        <button type="button" className="btn small" onClick={onGone} disabled={busy} aria-label={rowLabel(row, "빼기")}>빼기</button>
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
