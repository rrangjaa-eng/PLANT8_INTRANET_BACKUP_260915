"use client";
import { useRef, useState } from "react";
import { DateInput } from "@/components/DateInput";
import { AmountInput } from "@/components/AmountInput";
import { ClashNote } from "@/components/ClashNote";
import { GoneOption } from "@/components/GoneOption";
import { useKeepGroup, useKeptValue } from "@/components/keepGroup";
import { FieldName } from "@/components/FieldName";
import { CARD_ITEM_MAX, CARD_USER_ETC } from "@/lib/cardKinds";
import { DATE_RANGE } from "@/lib/dates";
import { rowLabel, rowName } from "@/lib/form";
import { newOnceToken } from "@/lib/onceToken";

/** 영수증 한 줄에 적힌 값. pick·typed: 사용자 칸에서 고른 값과 직접 적은 이름 (cardKinds.cardUserPick) */
export type CardRowVals = { date: string; pick: string; typed: string; reason: string; money: string; remark: string };

type User = Pick<CardRowVals, "pick" | "typed">;
const userName = (u: User) => (u.pick === CARD_USER_ETC ? u.typed : u.pick).trim();

/** 사용자 두 칸: 직원 고르기와 외부 사람 이름 */
function UserFields({ v, onSet, names, must, row }: { v: User; onSet: (part: Partial<User>) => void; names: string[]; must: boolean; row: string }) {
  const etc = v.pick === CARD_USER_ETC;
  return (
    <>
      <select name="used_name" value={v.pick} onChange={(e) => onSet({ pick: e.target.value })} required={must} aria-label={rowLabel(row, "사용자")} style={{ width: "100%" }}>
        <option value="">선택</option>
        <GoneOption value={v.pick} list={[...names, CARD_USER_ETC]} name={v.pick} />
        {names.map((n) => <option key={n} value={n}>{n}</option>)}
        <option value={CARD_USER_ETC}>{CARD_USER_ETC}</option>
      </select>
      {/* 줄 차례를 맞추려고 늘 함께 보낸다. 외부 사람일 때만 보인다. 안 보일 때는 빈 값을 보낸다: 적다 만 이름이 숨은 채 남으면 저장도 안 될 글자를 검사한다 */}
      <input name="used_name_text" value={etc ? v.typed : ""} onChange={(e) => onSet({ typed: e.target.value })} hidden={!etc} required={etc && must} maxLength={45} placeholder="외부 사람 이름" aria-label={rowLabel(row, "외부 사람 이름")} />
    </>
  );
}
/** 고칠 때의 사용자: 두 칸을 한 덩어리로 되살린다. 칸마다 되살리면 두 사람이 고친 「외부 사람」과 이름이 섞인다 */
function KeptUser({ now, names, row }: { now: User; names: string[]; row: string }) {
  const { box, val, setVal, clash, take } = useKeptValue<User>({ key: "card-user", now: { pick: now.pick, typed: now.typed }, same: (a, b) => a.pick === b.pick && userName(a) === userName(b), tell: (v) => `사용자: ${userName(v) || "(미입력)"}` });
  return (
    <div className="keep-own" data-keep-own="" data-clash={clash ? "1" : undefined} ref={box as React.Ref<HTMLDivElement>}>
      <UserFields v={val} onSet={(part) => setVal((o) => ({ ...o, ...part }))} names={names} must row={row} />
      {clash && <ClashNote label="사용자" other={userName(clash)} onTake={take} />}
    </div>
  );
}

/**
 * 법인카드 사용 내역 줄: 영수증마다 사용일·사용자·업체·금액·사용 내용을 따로 적는다.
 * 새로 등록할 때는 한 줄로 시작해 「항목 추가」로 늘린다(새 줄은 바로 윗줄의 사용일·사용자를 이어받는다). 고칠 때는 그 한 줄뿐이다.
 * oldDate: 날짜로 읽을 수 없는 옛 사용일(저장된 글 그대로). 빈칸으로만 보이면 적혀 있던 것을 모른 채 다른 날짜로 덮는다
 * once: 첫 줄의 한 번용 표(action.rowsOnce). 줄마다 하나씩 갖고, 첫 줄 것은 서버가 만든다(브라우저가 처음 그릴 때와 같아야 한다). 고칠 때는 없다
 * 늘어나는 줄은 통째로 되살리고(keepGroup), 고치는 한 줄은 다른 칸들처럼 칸마다 되살린다(FormKeeper, 사용자는 KeptUser).
 */
export function CardItems({ first, names, once, oldDate }: { first: CardRowVals; names: string[]; once?: string; oldDate?: string }) {
  const add = !!once;
  const [rows, setRows] = useState(() => [{ id: 0, v: first, once: once ?? "" }]);
  const next = useRef(1);
  const box = useRef<HTMLDivElement>(null);
  const written = (v: CardRowVals) => !!(v.reason.trim() || v.money.trim() || v.remark.trim());
  useKeepGroup({
    key: "card-items",
    form: () => box.current?.closest("form") ?? null,
    get: () => (add ? { orig: [], mine: rows.map(({ v, once }) => ({ v, once })) } : null),
    put: (_orig, mine) => {
      const list = (mine as { v: CardRowVals; once: string }[]).slice(0, CARD_ITEM_MAX);
      if (list.length) setRows(list.map((x) => ({ ...x, id: next.current++ })));
      return list.some((x) => written(x.v));
    },
    tell: () => rows.filter((r) => written(r.v)).map(({ v }) => `법인카드 사용: ${[v.date, userName(v), v.reason, v.money, v.remark].filter((x) => x.trim()).join(" · ")}`).join(" / "),
  });
  const set = (id: number, part: Partial<CardRowVals>) => setRows((all) => all.map((r) => (r.id === id ? { ...r, v: { ...r.v, ...part } } : r)));
  const more = () => setRows((all) => (all.length >= CARD_ITEM_MAX ? all : [...all, { id: next.current++, v: { ...all[all.length - 1].v, reason: "", money: "", remark: "" }, once: newOnceToken() }]));
  return (
    <div className="wide" ref={box} data-keep-own={add ? "" : undefined}>
      <table className="entry">
        <thead><tr><th className={add ? "no-del" : undefined}>#</th><th className="l" style={{ width: 150 }}><FieldName req>사용일</FieldName></th><th className="l" style={{ width: 150 }}><FieldName req>사용자</FieldName></th><th className="l"><FieldName req>업체</FieldName></th><th className="n"><FieldName req>금액</FieldName></th><th className="l">사용 내용</th></tr></thead>
        <tbody>
          {rows.map(({ id, v, once }, i) => {
            const row = rowName(i);
            // 적기 시작한 줄만 꼭 적는다(비워 둔 줄은 등록하지 않는다). 아무 줄도 적지 않았으면 첫 줄을 적게 한다
            const must = written(v) || (i === 0 && !rows.some((r) => written(r.v)));
            return (
              <tr key={id}>
                <td className="c nowrap">{add && <input type="hidden" name="_row_once" value={once} />}<span className="row-no">{i + 1}</span>{rows.length > 1 && <> <button type="button" className="btn small" onClick={() => setRows((all) => all.filter((r) => r.id !== id))} aria-label={rowLabel(row, "제외")}>제외</button></>}</td>
                <td className="l" data-l="사용일 *"><DateInput name="used_date" value={v.date} onChange={(e) => set(id, { date: e.target.value })} required={must} aria-label={rowLabel(row, "사용일")} {...DATE_RANGE} />{oldDate && !v.date && <small className="muted">저장된 사용일: 「{oldDate}」. 날짜를 선택해 주세요.</small>}</td>
                <td className="l" data-l="사용자 *">
                  {add ? <UserFields v={v} onSet={(part) => set(id, part)} names={names} must={must} row={row} /> : <KeptUser now={first} names={names} row={row} />}
                </td>
                <td className="l" data-l="업체 *"><input name="used_reason" value={v.reason} onChange={(e) => set(id, { reason: e.target.value })} maxLength={200} required={must} aria-label={rowLabel(row, "업체")} /></td>
                <td data-l="금액 *"><AmountInput name="used_money" value={v.money} onValue={(money) => set(id, { money })} neg required={must} aria-label={rowLabel(row, "금액")} /></td>
                <td className="l" data-l="사용 내용"><input name="used_remark" value={v.remark} onChange={(e) => set(id, { remark: e.target.value })} maxLength={1000} aria-label={rowLabel(row, "사용 내용")} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {add && (
        <p>
          <button type="button" className="btn" onClick={more} disabled={rows.length >= CARD_ITEM_MAX}>항목 추가</button>{" "}
          {rows.length >= CARD_ITEM_MAX && <small className="muted">한 번에 {CARD_ITEM_MAX}건까지 등록할 수 있습니다.</small>}
        </p>
      )}
    </div>
  );
}
