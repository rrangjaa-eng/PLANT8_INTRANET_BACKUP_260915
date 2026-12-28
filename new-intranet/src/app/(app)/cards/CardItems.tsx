"use client";
import { useRef, useState } from "react";
import { DateInput } from "@/components/DateInput";
import { AmountInput } from "@/components/AmountInput";
import { useKeepGroup } from "@/components/keepGroup";
import { CARD_ITEM_MAX, CARD_USER_ETC } from "@/lib/cardKinds";
import { DATE_RANGE } from "@/lib/dates";
import { rowLabel, rowName } from "@/lib/form";

/** 영수증 한 줄에 적힌 값. pick·typed: 사용자 칸에서 고른 값과 직접 적은 이름 (cardKinds.cardUserPick) */
export type CardRowVals = { date: string; pick: string; typed: string; reason: string; money: string; remark: string };

/**
 * 법인카드 사용 내역 줄: 영수증마다 사용일·사용자·업체·금액·사용 내용을 따로 적는다.
 * 새로 등록할 때는 한 줄로 시작해 「항목 추가」로 늘린다(새 줄은 바로 윗줄의 사용일·사용자를 이어받는다). 고칠 때는 그 한 줄뿐이다.
 * 늘어나는 줄은 통째로 되살리고(keepGroup), 고치는 한 줄은 다른 칸들처럼 칸마다 되살린다(FormKeeper).
 */
export function CardItems({ first, names, add }: { first: CardRowVals; names: string[]; add: boolean }) {
  const [rows, setRows] = useState(() => [{ id: 0, v: first }]);
  const next = useRef(1);
  const box = useRef<HTMLDivElement>(null);
  const written = (v: CardRowVals) => !!(v.reason.trim() || v.money.trim() || v.remark.trim());
  useKeepGroup({
    key: "card-items",
    form: () => box.current?.closest("form") ?? null,
    get: () => (add ? { orig: [], mine: rows.map((r) => r.v) } : null),
    put: (_orig, mine) => {
      const list = (mine as CardRowVals[]).slice(0, CARD_ITEM_MAX);
      if (list.length) setRows(list.map((v) => ({ id: next.current++, v })));
      return list.some(written);
    },
    tell: () => rows.filter((r) => written(r.v)).map(({ v }) => `법인카드 사용: ${[v.date, v.pick === CARD_USER_ETC ? v.typed : v.pick, v.reason, v.money, v.remark].filter((x) => x.trim()).join(" · ")}`).join(" / "),
  });
  const set = (id: number, part: Partial<CardRowVals>) => setRows((all) => all.map((r) => (r.id === id ? { ...r, v: { ...r.v, ...part } } : r)));
  const more = () => setRows((all) => (all.length >= CARD_ITEM_MAX ? all : [...all, { id: next.current++, v: { ...all[all.length - 1].v, reason: "", money: "", remark: "" } }]));
  return (
    <div className="wide" ref={box} data-keep-own={add ? "" : undefined}>
      <table className="entry">
        <thead><tr><th style={add ? { width: 64 } : undefined}>#</th><th style={{ width: 150 }}>사용일 *</th><th style={{ width: 150 }}>사용자 *</th><th>업체 *</th><th className="n">금액 *</th><th>사용 내용</th></tr></thead>
        <tbody>
          {rows.map(({ id, v }, i) => {
            const row = rowName(i);
            // 첫 줄은 꼭 적는다. 그 아래는 적기 시작한 줄만 (비워 둔 줄은 등록하지 않는다)
            const must = i === 0 || written(v);
            const etc = v.pick === CARD_USER_ETC;
            return (
              <tr key={id}>
                <td className="c">{i + 1}{rows.length > 1 && <> <button type="button" className="btn small" onClick={() => setRows((all) => all.filter((r) => r.id !== id))} aria-label={rowLabel(row, "빼기")}>빼기</button></>}</td>
                <td data-l="사용일"><DateInput name="used_date" value={v.date} onChange={(e) => set(id, { date: e.target.value })} required={must} aria-label={rowLabel(row, "사용일")} {...DATE_RANGE} /></td>
                <td data-l="사용자">
                  <select name="used_name" value={v.pick} onChange={(e) => set(id, { pick: e.target.value })} required={must} aria-label={rowLabel(row, "사용자")} style={{ width: "100%" }}>
                    <option value="">고르기</option>
                    {names.map((n) => <option key={n}>{n}</option>)}
                    <option>{CARD_USER_ETC}</option>
                  </select>
                  {/* 줄 차례를 맞추려고 늘 함께 보낸다. 외부 사람일 때만 보인다 */}
                  <input name="used_name_text" value={v.typed} onChange={(e) => set(id, { typed: e.target.value })} hidden={!etc} required={etc && must} maxLength={45} placeholder="외부 사람 이름" aria-label={rowLabel(row, "외부 사람 이름")} />
                </td>
                <td data-l="업체"><input name="used_reason" value={v.reason} onChange={(e) => set(id, { reason: e.target.value })} maxLength={200} required={must} aria-label={rowLabel(row, "업체")} /></td>
                <td data-l="금액"><AmountInput name="used_money" value={v.money} onValue={(money) => set(id, { money })} neg required={must} aria-label={rowLabel(row, "금액")} /></td>
                <td data-l="사용 내용"><input name="used_remark" value={v.remark} onChange={(e) => set(id, { remark: e.target.value })} maxLength={1000} aria-label={rowLabel(row, "사용 내용")} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {add && (
        <p>
          <button type="button" className="btn" onClick={more} disabled={rows.length >= CARD_ITEM_MAX}>항목 추가</button>{" "}
          <small className="muted">{rows.length >= CARD_ITEM_MAX ? `한 번에 ${CARD_ITEM_MAX}건까지 등록할 수 있습니다. 등록한 뒤 이어서 적어 주세요.` : "영수증마다 한 항목씩 적습니다. 비워 둔 항목은 등록하지 않습니다."}</small>
        </p>
      )}
    </div>
  );
}
