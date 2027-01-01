"use client";
import { DateInput } from "@/components/DateInput";
import { DATE_RANGE, showDate } from "@/lib/dates";
import { ISSUER_MAX, INVOICE_MEMO_MAX } from "@/lib/invoices";
import { splitInvoiceAmount, typedAmount, won } from "@/lib/money";
import { cutSplit, invoiceDateMissing } from "@/lib/oddValues";
import { newOnceToken } from "@/lib/onceToken";
import { AmountInput } from "./AmountInput";
import { ClashNote } from "./ClashNote";
import { useEffect, useRef, useState } from "react";
import { CLIENT_SET } from "./ActionForm";
import { SameBillBox } from "./SameBills";
import { SAME_LABEL, sameBills, sameMark, type SameBill } from "@/lib/reserveRules";
import { useKeptValue } from "./keepGroup";
import { listen } from "./formDom";
import { FieldName } from "./FieldName";
import { keptRaw, sameInvoices, savedInvoices, type InvoiceRow } from "@/lib/sameSaved";

type Row = InvoiceRow;
const EMPTY: Row = { money: "", date: "", issuer: "", memo: "" };
const hasMemo = (money = "") => !!splitInvoiceAmount(money)?.memo;
const say = (l: Row[]) => savedInvoices(l).map((r) => `${r.money || "금액 없음"} (${showDate(r.date) || r.raw || "발행일 없음"}${[r.issuer, r.memo, r.cut && `리저브로 전환할 금액 ${r.cut}`, r.po && `리저브 PO 번호 ${r.po}`].filter(Boolean).map((t) => ` · ${t}`).join("")})`).join(", ");
const sumOf = (l: { money: string }[]) => l.reduce((s, r) => s + (typedAmount(splitInvoiceAmount(r.money)?.amount ?? "", true) || 0), 0);
/** 전환할 금액을 적은 줄: 프로젝트와 리저브로 나뉘는 금액. 아직 읽을 수 없으면 아무것도 보이지 않는다 */
const splitOf = (r: Row) => {
  const total = typedAmount(splitInvoiceAmount(r.money)?.amount ?? "", true), cut = typedAmount(r.cut ?? "");
  return r.money.trim() && r.cut?.trim() && !Number.isNaN(total) && !Number.isNaN(cut) ? cutSplit(total, cut) : null;
};

/** 「미발행 잔액」 단추가 같은 폼의 계산서 줄에 알리는 것. detail: 화면을 열 때의 잔액 */
const FILL = "p8-invoice-fill";
export function FillLeft({ left }: { left: number }) {
  return <button type="button" className="btn small" title="빈 항목에 이 금액 입력" onClick={(e) => e.currentTarget.form?.dispatchEvent(new CustomEvent(FILL, { detail: left }))}>미발행 잔액 <b>{won(left)}</b></button>;
}

/** 끝의 빈 줄을 정리하고 적을 자리를 남긴다(앞쪽 줄의 차례는 그대로: 줄마다 붙는 표시가 차례로 맞춰진다) */
const pad = (rows: Row[]) => {
  let n = rows.length;
  while (n && !rows[n - 1].money.trim() && !rows[n - 1].date && !keptRaw(rows[n - 1]) && !rows[n - 1].issuer?.trim() && !rows[n - 1].memo?.trim() && !rows[n - 1].cut?.trim() && !rows[n - 1].po?.trim()) n--;
  const has = rows.slice(0, n);
  return [...has, ...Array.from({ length: Math.max(1, 3 - has.length) }, () => EMPTY)];
};

/**
 * 계산서 발행 줄. 옛 화면처럼 「추가」로 줄을 늘린다. 칸을 모두 비운 줄은 저장하지 않는다.
 * 금액 칸은 옛 자료처럼 숫자 뒤에 메모를 붙일 수 있다: 22,629,017(카결 28,999,000). 합계에는 맨 앞 숫자만 들어간다.
 * 전환이 끝나면(amountOnly) 금액만 받는다. 이미 메모가 적힌 금액은 그대로 둔다(사용자 결정 2026-12-30). 막는 것은 저장(projects/actions readInvoices)이 한다.
 * 다시 저장 충돌 때는 계산서 전체를 한 덩어리로 합친다(1차 검토 3): 줄에 번호가 없어, 한 사람이 가운데 줄을 지우고 다른 사람이 줄을 더하면
 * 차례로 합칠 때 금액과 날짜가 서로 다른 계산서의 것으로 섞인다.
 */
export function InvoiceRows({ rows, advance = [], amountOnly = false, cut, moveHref }: {
  rows: { money: string; date: string; raw?: string; issuer?: string; memo?: string }[];
  /** 전환이 끝났는가: 금액 칸에 메모를 붙일 수 없다 */
  amountOnly?: boolean;
  /**
   * 「리저브로 전환할 금액」을 받는가(전환 뒤, 리저브 메뉴가 열려 있을 때 관리팀만). 저장이 그만큼 줄에서 빼고 「리저브」에 등록한다(projects/actions).
   * 계산서 한 장에 프로젝트분과 행사가 정해지지 않은 금액이 섞였을 때 같은 계산서를 두 번 등록하지 않게(12-31 사용자 결정). 이미 등록된 관련 계산서(list)가 있으면 줄마다 보이고 체크를 받는다(reserveRules.sameBills).
   */
  cut?: { pro: number; list: SameBill[] };
  /** 예전에 리저브를 입력하던 프로젝트: 「리저브로 전환」 대신 이관 화면으로 보낸다 */
  moveHref?: string;
  /** 줄마다 「선수금」인가 (rows 와 같은 순서). 판단은 서버가 carryRules.advanceFlags 로 한다. 이 부품은 연도를 읽지 않는다 */
  advance?: boolean[];
}) {
  const now: Row[] = rows.map((r) => ({ money: r.money, date: r.date, issuer: r.issuer ?? "", memo: r.memo ?? "", ...(r.raw && { raw: r.raw, alone: !r.money }) }));
  const { box, val: list, setVal: setList, clash, take } = useKeptValue<Row[]>({ key: "invoices", now, same: sameInvoices, load: pad, tell: (v) => `계산서: ${say(v) || "(모두 삭제)"}` });
  const set = (i: number, patch: Partial<Row>) => setList((l) => l.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  // 저장된 줄의 표시(선수금)는 그 줄 내용이 저장된 그대로일 때만 맞다
  const kept = (i: number) => !!rows[i] && !!list[i] && rows[i].money === list[i].money && rows[i].date === list[i].date && (rows[i].raw || "") === (list[i].raw ?? "");
  // 메모가 적힌 채 저장된 금액의 칸은 글자를 받는다: 숫자만 받는 칸에 넣으면 고치지 않은 옛 값이 잘못된 값으로 표시된다
  const plain = (i: number, money: string) => amountOnly && !hasMemo(rows[i]?.money) && !rows.some((r) => r.money === money && hasMemo(money));
  const [cutOn, setCutOn] = useState(false);
  // 발행일은 줄에서, 클라이언트는 같은 폼의 칸에서 읽는다(ClientFields 가 바뀔 때마다 알린다)
  const [client, setClient] = useState("");
  const add = useRef<HTMLDivElement>(null), on = !!cut;
  useEffect(() => {
    const form = add.current?.closest("form");
    if (!on || !form) return;
    const again = () => { const e = form.elements.namedItem("client"); setClient(e instanceof HTMLSelectElement || e instanceof HTMLInputElement ? e.value : ""); };
    again();
    form.addEventListener(CLIENT_SET, again);
    return () => form.removeEventListener(CLIENT_SET, again);
  }, [on]);
  // 금액만 적고 발행일이 빈 줄. 저장과 같은 기준이라 발행일 없이 저장된 옛 줄은 그대로 둘 수 있다
  const noDate = new Set(invoiceDateMissing(list.map((r) => ({ money: r.money, date: r.date, raw: keptRaw(r) })), rows.map((r) => ({ money: r.money, date: r.date || r.raw || "" }))));
  // 잔액에서 이 화면에 더 적은 만큼을 빼고 빈 줄에 넣는다. 발행일은 사람이 정하므로 그 칸으로 간다
  const dateAt = useRef<number | null>(null);
  useEffect(() => listen([[add.current?.closest("form"), FILL, (e: Event) => {
    const left = (e as CustomEvent<number>).detail - (sumOf(list) - sumOf(rows));
    if (left <= 0) return;
    const free = list.findIndex((r) => !r.money.trim() && !r.date && !keptRaw(r)), at = free < 0 ? list.length : free;
    dateAt.current = at;
    setList((l) => (free < 0 ? [...l, { ...EMPTY, money: won(left) }] : l.map((r, k) => (k === at ? { ...r, money: won(left) } : r))));
  }]]), [list, rows]);
  useEffect(() => {
    if (dateAt.current === null) return;
    (box.current as HTMLElement | null)?.querySelectorAll<HTMLInputElement>('[name="invoice_date"]')[dateAt.current]?.focus();
    dateAt.current = null;
  }, [list, box]);
  const same = (r: Row) => (cut && r.cut?.trim() ? sameBills(cut.list, { client_code: client, date: r.date, pros: [cut.pro] }) : []);
  const cutting = !!cut && (cutOn || list.some((r) => r.cut?.trim() || r.po?.trim()));
  return (
    <div className="keep-own" data-keep-own="" data-clash={clash ? "1" : undefined} ref={box as React.Ref<HTMLDivElement>}>
      {list.map((r, i) => (
        <div key={i} className={`invoice-row${advance.some(Boolean) ? " adv" : ""}`}>
          {plain(i, r.money)
            ? <label>금액<AmountInput name="invoice_money" value={r.money} onValue={(money) => set(i, { money })} neg maxLength={60} /></label>
            : <label>금액<input className="num" name="invoice_money" value={r.money} onChange={(e) => set(i, { money: e.target.value })} maxLength={60} size={26} placeholder="금액 (메모)" title="숫자로 시작. 메모는 숫자 뒤 괄호 안에" /></label>}
          <label><FieldName req={noDate.has(i)}>발행일</FieldName><DateInput name="invoice_date" required={noDate.has(i)} className={noDate.has(i) ? "bad" : undefined} value={r.date} onChange={(e) => set(i, { date: e.target.value, raw: undefined })} {...DATE_RANGE} /></label>
          <label>발행처<input name="invoice_issuer" value={r.issuer ?? ""} onChange={(e) => set(i, { issuer: e.target.value })} maxLength={ISSUER_MAX} /></label>
          <label>메모<input name="invoice_memo" value={r.memo ?? ""} onChange={(e) => set(i, { memo: e.target.value })} maxLength={INVOICE_MEMO_MAX} /></label>
          <input type="hidden" name="invoice_raw" value={keptRaw(r)} />
          {cutting && (r.money.trim() || r.cut?.trim() || r.po?.trim() ? (
            <div className="invoice-cut">
              <label>리저브로 전환할 금액<AmountInput name="invoice_cut" value={r.cut ?? ""} onValue={(cut) => { setCutOn(true); set(i, cut.trim() ? { cut, once: r.once ?? newOnceToken() } : { cut, once: undefined, ok: undefined }); }} maxLength={20} /></label>
              <label>리저브 PO 번호<input name="invoice_po" value={r.po ?? ""} onChange={(e) => { setCutOn(true); set(i, { po: e.target.value }); }} maxLength={60} /></label>
              <input type="hidden" name="invoice_once" value={r.once ?? ""} />
              <input type="hidden" name="invoice_ok" value={r.ok ?? ""} />
              {splitOf(r) && <small className={splitOf(r)!.problem ? "error" : "muted"} role="status">{splitOf(r)!.problem || splitOf(r)!.text}</small>}
              {same(r).length > 0 && (
                <SameBillBox hits={same(r)} label={SAME_LABEL.cut}><input type="checkbox" required checked={r.ok === sameMark(same(r))} onChange={(e) => set(i, { ok: e.target.checked ? sameMark(same(r)) : undefined })} /></SameBillBox>
              )}
            </div>
          ) : ["invoice_cut", "invoice_po", "invoice_once", "invoice_ok"].map((n) => <input key={n} type="hidden" name={n} value="" />))}
          {advance[i] && kept(i) ? <span className="chip info">선수금</span> : null}
          {keptRaw(r) ? <small className="muted">저장된 발행일: 「{keptRaw(r)}」. 날짜를 선택하면 바뀌고, 비워 두면 그대로 둡니다.</small> : null}
        </div>
      ))}
      {clash && <ClashNote label="계산서" other={say(clash)} onTake={take} />}
      <div className="inline invoice-add" ref={add}>
        <button type="button" className="btn small" onClick={() => setList((l) => [...l, EMPTY])}>계산서 항목 추가</button>
        {moveHref && <a className="btn small" href={moveHref}>리저브로 이관</a>}
        {cut && !cutting && <button type="button" className="btn small" disabled={!list.some((r) => r.money.trim())} onClick={() => setCutOn(true)}>리저브로 전환</button>}
      </div>
    </div>
  );
}
