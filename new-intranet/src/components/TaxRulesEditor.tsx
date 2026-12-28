"use client";
import { useRef, useState } from "react";
import { ClashNote } from "./ClashNote";
import { useKeepGroup } from "./keepGroup";
import { mergeMine } from "@/lib/mergeMine";
import { fmtAmount } from "@/lib/money";
import { rowLabel, rowName } from "@/lib/form";
import { checkFormula, FORMULA_MAX, ruleCalc, TAX_MODE_LABEL, type TaxMode, type TaxRule } from "@/lib/taxFormula";

const won = (n: number) => `${fmtAmount(n)}원`;
const SAMPLES = [1_000_000, 123_456];
const MODES = Object.keys(TAX_MODE_LABEL) as TaxMode[];

type Row = TaxRule & { key: number };
const cleanOf = (rows: TaxRule[]) => rows.map((r) => ({ id: r.id ?? "", name: r.name.trim(), mode: r.mode, formula: r.mode === "none" ? "" : r.formula.trim() }));
const same = (a: TaxRule[], b: TaxRule[]) => JSON.stringify(cleanOf(a)) === JSON.stringify(cleanOf(b));

/**
 * 시스템 설정의 세금 구분 표: 구분 이름 · 계산 방식 · 계산식 · 미리 보기.
 * 식을 적는 대로 예시 금액의 결과를 보여 주어 저장 전에 확인한다. 저장 값은 숨은 칸 taxRules(JSON) 하나.
 * 줄마다 구분 번호(id)를 함께 보낸다: 이름을 바꾸거나 지운 것은 서버가 번호로 알아내 「예전 이름」·지운 구분으로 남긴다.
 * 저장이 거절되면 표 전체를 한 덩어리로 되돌려 받는다(keepGroup): 보이는 칸에 이름이 없어 예전엔 적던 것이 말없이 사라졌다.
 * props.rules 에는 지운 구분(off)을 넣지 않는다.
 */
export function TaxRulesEditor(props: { rules: TaxRule[] }) {
  const [rows, setRows] = useState<Row[]>(() => props.rules.map((r, i) => ({ ...r, key: i })));
  const [nextKey, setNextKey] = useState(props.rules.length);
  const [orig, setOrig] = useState<TaxRule[]>(props.rules);
  const [other, setOther] = useState<TaxRule[] | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const load = (list: TaxRule[]) => {
    setRows(list.map((r, i) => ({ ...r, key: nextKey + i })));
    setNextKey(nextKey + list.length);
  };
  useKeepGroup({
    key: "taxRules",
    form: () => box.current?.closest("form") ?? null,
    get: () => (same(rows, orig) ? null : { orig, mine: rows }),
    put: (o, m) => {
      const r = mergeMine(o as TaxRule[], m as TaxRule[], props.rules, same);
      setOrig(props.rules);
      load(r.value);
      setOther(r.clash ?? null);
      return true;
    },
  });
  const clash = other && !same(rows, other) ? other : null;
  const set = (key: number, patch: Partial<TaxRule>) => setRows((list) => list.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const move = (i: number, d: number) =>
    setRows((list) => {
      const j = i + d;
      if (j < 0 || j >= list.length) return list;
      const out = [...list];
      [out[i], out[j]] = [out[j], out[i]];
      return out;
    });
  const clean = cleanOf(rows);

  return (
    <div className="taxrules" data-keep-own="" data-clash={clash ? "1" : undefined} ref={box}>
      <input type="hidden" name="taxRules" value={JSON.stringify(clean)} />
      <table className="tbl-cyan">
        <thead>
          <tr><th className="w19p">구분 이름</th><th className="w16p">계산 방식</th><th className="w28p">계산식</th><th>미리 보기 (공급가 → 지급 금액)</th><th>순서·삭제</th></tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const bad = r.mode === "none" ? "" : !r.formula.trim() ? "계산식을 적어 주세요." : checkFormula(r.formula, r.mode);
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
                    <input className={bad ? "bad" : undefined} value={r.formula} maxLength={FORMULA_MAX} aria-label={rowLabel(rowName(i), "계산식")} spellCheck={false}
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
                  <button type="button" className="btn small" disabled={rows.length <= 1} onClick={() => setRows((list) => list.filter((x) => x.key !== r.key))} aria-label={rowLabel(rowName(i), "삭제")}>삭제</button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {clash && <ClashNote label="세금 구분" other={clash.map((r) => `${r.name} — ${TAX_MODE_LABEL[r.mode]}${r.mode === "none" ? "" : ` ${r.formula}`}`).join(", ")} onTake={() => load(clash)} />}
      <button type="button" className="btn small" disabled={rows.length >= 20}
        onClick={() => { setRows((list) => [...list, { name: "", mode: "none", formula: "", key: nextKey }]); setNextKey(nextKey + 1); }}>
        구분 더하기
      </button>
    </div>
  );
}
