"use client";
import { useState } from "react";
import { checkFormula, FORMULA_MAX, ruleCalc, TAX_MODE_LABEL, type TaxMode, type TaxRule } from "@/lib/taxFormula";

const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;
const SAMPLES = [1_000_000, 123_456];
const MODES = Object.keys(TAX_MODE_LABEL) as TaxMode[];

/**
 * 시스템 설정의 세금 구분 표: 구분 이름 · 계산 방식 · 계산식 · 미리 보기.
 * 식을 적는 대로 예시 금액의 결과를 보여 주어 저장 전에 확인한다. 저장 값은 숨은 칸 taxRules(JSON) 하나.
 */
export function TaxRulesEditor(props: { rules: TaxRule[] }) {
  const [rows, setRows] = useState(() => props.rules.map((r, i) => ({ ...r, key: i })));
  const [nextKey, setNextKey] = useState(props.rules.length);
  const set = (key: number, patch: Partial<TaxRule>) => setRows((list) => list.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const move = (i: number, d: number) =>
    setRows((list) => {
      const j = i + d;
      if (j < 0 || j >= list.length) return list;
      const out = [...list];
      [out[i], out[j]] = [out[j], out[i]];
      return out;
    });
  const clean = rows.map(({ name, mode, formula }) => ({ name: name.trim(), mode, formula: mode === "none" ? "" : formula.trim() }));

  return (
    <div className="taxrules">
      <input type="hidden" name="taxRules" value={JSON.stringify(clean)} />
      <table className="tbl-cyan">
        <thead>
          <tr><th style={{ width: "19%" }}>구분 이름</th><th style={{ width: "16%" }}>계산 방식</th><th style={{ width: "28%" }}>계산식</th><th>미리 보기 (공급가 → 지급 금액)</th><th>순서·삭제</th></tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const bad = r.mode === "none" ? "" : !r.formula.trim() ? "계산식을 적어 주세요." : checkFormula(r.formula);
            return (
              <tr key={r.key}>
                <td><input value={r.name} maxLength={45} required aria-label="구분 이름" onChange={(e) => set(r.key, { name: e.target.value })} /></td>
                <td>
                  <select value={r.mode} aria-label="계산 방식" onChange={(e) => set(r.key, { mode: e.target.value as TaxMode })}>
                    {MODES.map((m) => <option key={m} value={m}>{TAX_MODE_LABEL[m]}</option>)}
                  </select>
                </td>
                <td>
                  {r.mode === "none" ? <span className="muted">공급가 그대로</span> : (
                    <input className={bad ? "bad" : undefined} value={r.formula} maxLength={FORMULA_MAX} aria-label="계산식" spellCheck={false}
                      placeholder={r.mode === "pay" ? "공급가 * 0.967" : "반올림(공급가 * 10%)"} onChange={(e) => set(r.key, { formula: e.target.value })} />
                  )}
                </td>
                <td>
                  {bad ? <span className="error">{bad}</span> : SAMPLES.map((n) => {
                    const c = ruleCalc({ name: r.name, mode: r.mode, formula: r.formula }, n);
                    return <div key={n}>{won(n)} → <b>{won(c.pay)}</b>{r.mode !== "none" && <span className="muted"> ({c.pay >= n ? "+" : "−"}{won(Math.abs(c.pay - n))})</span>}</div>;
                  })}
                </td>
                <td className="c" style={{ whiteSpace: "nowrap" }}>
                  <button type="button" className="btn small" disabled={i === 0} onClick={() => move(i, -1)} aria-label="위로">▲</button>{" "}
                  <button type="button" className="btn small" disabled={i === rows.length - 1} onClick={() => move(i, 1)} aria-label="아래로">▼</button>{" "}
                  <button type="button" className="btn small" disabled={rows.length <= 1} onClick={() => setRows((list) => list.filter((x) => x.key !== r.key))}>삭제</button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <button type="button" className="btn small" disabled={rows.length >= 20}
        onClick={() => { setRows((list) => [...list, { name: "", mode: "none", formula: "", key: nextKey }]); setNextKey(nextKey + 1); }}>
        구분 더하기
      </button>
    </div>
  );
}
