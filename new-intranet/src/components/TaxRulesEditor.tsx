"use client";
import { useEffect, useRef } from "react";
import { FieldName } from "@/components/FieldName";
import { ClashNote } from "./ClashNote";
import { OddAsk } from "./OddAsk";
import { useKeptValue } from "./keepGroup";
import { fmtAmount } from "@/lib/money";
import { rowLabel, rowName } from "@/lib/form";
import { askTaxRules } from "@/lib/oddValues";
import { checkFormula, FORMULA_MAX, ruleCalc, sameTaxRules, TAX_MODE_LABEL, type TaxMode, type TaxRule } from "@/lib/taxFormula";

const won = (n: number) => `${fmtAmount(n)}원`;
const SAMPLES = [1_000_000, 123_456];
const MODES = Object.keys(TAX_MODE_LABEL) as TaxMode[];

type Row = TaxRule & { key: number };
const cleanOf = (rows: TaxRule[]) => rows.map((r) => ({ id: r.id ?? "", name: r.name.trim(), mode: r.mode, formula: r.mode === "none" ? "" : r.formula.trim() }));

/**
 * 시스템 설정의 세금 구분 표: 구분 이름 · 계산 방식 · 계산식 · 미리 보기.
 * 식을 적는 대로 예시 금액의 결과를 보여 주어 저장 전에 확인한다. 저장 값은 숨은 칸 taxRules(JSON) 하나.
 * 줄마다 구분 번호(id)를 함께 보낸다: 이름을 바꾸거나 지운 것은 서버가 번호로 알아내 「예전 이름」·지운 구분으로 남긴다.
 * 저장이 거절되면 표 전체를 한 덩어리로 되돌려 받는다(keepGroup): 보이는 칸에 이름이 없어 예전엔 적던 것이 말없이 사라졌다.
 * props.rules 에는 지운 구분(off)을 넣지 않는다.
 */
export function TaxRulesEditor(props: { rules: TaxRule[] }) {
  const next = useRef(0);
  const keyed = (list: TaxRule[]): Row[] => list.map((r) => ({ ...r, key: next.current++ }));
  const { box, val: rows, setVal: setRows, clash, take } = useKeptValue<TaxRule[], Row[]>({ key: "taxRules", now: props.rules, same: sameTaxRules, load: keyed, tell: (v) => `세금 구분: ${cleanOf(v).map((r) => (r.formula ? `${r.name} (${r.formula})` : r.name)).join(", ")}` });
  const set = (key: number, patch: Partial<TaxRule>) => setRows((list) => list.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= rows.length) return;
    moved.current = { at: j, d };
    setRows((list) => {
      const out = [...list];
      [out[i], out[j]] = [out[j], out[i]];
      return out;
    });
  };
  const clean = cleanOf(rows);
  // 「삭제」 단추는 줄과 함께 사라진다: 키보드 자리를 그 자리에 올라온 줄의 첫 칸, 마지막 줄이었으면 「구분 더하기」로 옮긴다
  const refocus = useRef<number | null>(null);
  // ▲▼ 로 옮긴 줄: 누른 단추에 그대로 두어 이어서 누르게 한다. 맨 끝에 닿아 꺼졌으면 반대쪽 단추(LineMove 와 같다)
  const moved = useRef<{ at: number; d: -1 | 1 } | null>(null);
  const add = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const m = moved.current;
    moved.current = null;
    if (m) {
      const [up, down] = box.current?.querySelectorAll("tbody tr")[m.at]?.querySelectorAll("button") ?? [];
      const [a, b] = m.d < 0 ? [up, down] : [down, up];
      (a?.disabled ? b : a)?.focus();
      return;
    }
    const i = refocus.current;
    if (i === null) return;
    refocus.current = null;
    (box.current?.querySelectorAll("tbody tr")[i]?.querySelector("input") ?? add.current)?.focus();
  }, [rows, box]);

  return (
    <div className="taxrules" data-keep-own="" data-clash={clash ? "1" : undefined} ref={box as React.Ref<HTMLDivElement>}>
      <input type="hidden" name="taxRules" value={JSON.stringify(clean)} />
      <OddAsk asks={() => askTaxRules(clean, props.rules)} />
      <table className="tbl-cyan">
        <thead>
          <tr><th className="l w19p"><FieldName req>구분 이름</FieldName></th><th className="l w16p">계산 방식</th><th className="l w28p">계산식</th><th className="l">미리 보기 (공급가 → 지급 금액)</th><th className="l">순서·삭제</th></tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const bad = r.mode === "none" ? "" : !r.formula.trim() ? "계산식을 입력해 주세요." : checkFormula(r.formula, r.mode);
            return (
              <tr key={r.key}>
                <td><input value={r.name} maxLength={45} required aria-label={rowLabel(rowName(i), "구분 이름")} onChange={(e) => set(r.key, { name: e.target.value })} />{!!r.was?.length && <small className="muted">예전 이름: {r.was.join(", ")}</small>}</td>
                <td>
                  <select value={r.mode} aria-label={rowLabel(rowName(i), "계산 방식")} onChange={(e) => set(r.key, { mode: e.target.value as TaxMode })}>
                    {MODES.map((m) => <option key={m} value={m}>{TAX_MODE_LABEL[m]}</option>)}
                  </select>
                </td>
                <td>
                  {r.mode === "none" ? <span className="muted">공급가 그대로</span> : (
                    <input ref={(el) => el?.setCustomValidity(bad ?? "")} className={bad ? "bad" : undefined} value={r.formula} maxLength={FORMULA_MAX} aria-label={rowLabel(rowName(i), "계산식")} spellCheck={false}
                      placeholder={r.mode === "pay" ? "공급가 * 0.967" : "반올림(공급가 * 10%)"} onChange={(e) => set(r.key, { formula: e.target.value })} />
                  )}
                </td>
                <td>
                  {bad ? <span className="error">{bad}</span> : SAMPLES.map((n) => {
                    const c = ruleCalc({ name: r.name, mode: r.mode, formula: r.formula }, n);
                    return <div key={n}>{won(n)} → <b>{won(c.pay)}</b>{r.mode !== "none" && <span className="muted"> ({c.pay >= n ? "+" : "−"}{won(Math.abs(c.pay - n))})</span>}</div>;
                  })}
                </td>
                <td className="c nowrap">
                  <button type="button" className="btn small" disabled={i === 0} onClick={() => move(i, -1)} aria-label={rowLabel(rowName(i), "위로")}>▲</button>{" "}
                  <button type="button" className="btn small" disabled={i === rows.length - 1} onClick={() => move(i, 1)} aria-label={rowLabel(rowName(i), "아래로")}>▼</button>{" "}
                  <button type="button" className="btn small" disabled={rows.length <= 1} onClick={() => { refocus.current = i; setRows((list) => list.filter((x) => x.key !== r.key)); }} aria-label={rowLabel(rowName(i), "삭제")}>삭제</button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {clash && <ClashNote label="세금 구분" other={clash.map((r) => `${r.name} — ${TAX_MODE_LABEL[r.mode]}${r.mode === "none" ? "" : ` ${r.formula}`}`).join(", ")} onTake={() => { refocus.current = 0; take(); }} />}
      <button ref={add} type="button" className="btn small" disabled={rows.length >= 20}
        onClick={() => { const key = next.current++; setRows((list) => [...list, { name: "", mode: "none", formula: "", key }]); }}>
        구분 추가
      </button>
    </div>
  );
}
