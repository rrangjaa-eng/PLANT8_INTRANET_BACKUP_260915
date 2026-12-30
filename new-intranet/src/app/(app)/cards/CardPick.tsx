"use client";
import { useRef, useState } from "react";
import { ClashNote } from "@/components/ClashNote";
import { useKeepGroup, useKeptValue } from "@/components/keepGroup";
import { FieldName } from "@/components/FieldName";

export type CardChoice = { value: string; label: string };
type Props = { cards: CardChoice[]; now: string };

/**
 * 사용 카드 고르는 칸(라디오). 보통 칸처럼 이름으로 되살리면 미리 골라 둔 카드(지난번 카드)와 견줘 「고치지 않음」으로 보고,
 * 그사이 지난번 카드가 달라졌으면 내가 고른 카드가 말없이 바뀐다. 그래서 고른 값을 여기서 쥐고 되살린다.
 * now: 고칠 때는 저장된 카드번호, 새로 쓸 때는 미리 골라 둘 카드번호
 */
export const CardPick = ({ add, ...p }: Props & { add: boolean }) => (add ? <NewPick {...p} /> : <SavedPick {...p} />);

const labelOf = (cards: CardChoice[], v: string) => cards.find((k) => k.value === v)?.label ?? v;

/** 새로 쓸 때: 저장된 값이 없으므로 늘 내가 고른 것을 되살린다 */
function NewPick({ cards, now }: Props) {
  const box = useRef<HTMLFieldSetElement>(null);
  const [val, setVal] = useState(now);
  useKeepGroup({
    key: "card",
    form: () => box.current?.closest("form") ?? null,
    get: () => ({ orig: "", mine: val }),
    put: (_orig, mine) => {
      setVal(String(mine));
      return mine !== now;
    },
    tell: () => (val === now ? "" : `사용 카드: ${labelOf(cards, val)}`),
  });
  return <fieldset className="wide" data-keep-own="" ref={box}><Radios cards={cards} val={val} onPick={setVal} /></fieldset>;
}

function SavedPick({ cards, now }: Props) {
  const { box, val, setVal, clash, take } = useKeptValue<string>({ key: "card", now, same: (a, b) => a === b, tell: (v) => `사용 카드: ${labelOf(cards, v)}` });
  return (
    <fieldset className="wide" data-keep-own="" data-clash={clash !== null ? "1" : undefined} ref={box as React.Ref<HTMLFieldSetElement>}>
      <Radios cards={cards} val={val} onPick={setVal} />
      {clash !== null && <ClashNote label="사용 카드" other={labelOf(cards, clash)} onTake={take} />}
    </fieldset>
  );
}

const Radios = ({ cards, val, onPick }: { cards: CardChoice[]; val: string; onPick: (v: string) => void }) => (
  <>
    <legend><FieldName req>사용 카드</FieldName></legend>
    {cards.map((k) => (
      <label key={k.value} className="inline">
        <input type="radio" name="card_gbn" value={k.value} checked={val === k.value} onChange={() => onPick(k.value)} required /> {k.label}
      </label>
    ))}
    {!cards.length && <span className="muted">선택할 수 있는 법인카드가 없습니다. 관리팀에 「보유 법인카드」 등록을 요청해 주세요.</span>}
  </>
);
