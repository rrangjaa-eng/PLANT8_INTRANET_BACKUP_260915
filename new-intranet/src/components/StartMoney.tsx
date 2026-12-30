"use client";
import { AmountInput } from "./AmountInput";
import { ClashNote } from "./ClashNote";
import { useKeptValue } from "./keepGroup";
import { tidyAmount } from "@/lib/money";
import { sameAmount } from "@/lib/sameSaved";
import { FieldName } from "@/components/FieldName";

/**
 * 등록 양식의 금액 칸. start(남은 잔액 등)를 미리 넣어 주고, 화면을 다시 불러와 start 가 바뀌면 따라 바뀐다.
 * 사람이 고친 금액은 그대로 두고, 그사이 바뀐 start 를 겹침으로 보인다(등록 양식에는 저장된 값이 없으므로 start 가 견줄 값이다). 예전엔 처음 넣은 금액을 계속 쥐고 있어 등록한 뒤에도 옛 잔액이 남았다(5차 검토 26).
 */
export function StartMoney({ name, label, start, neg = false }: { name: string; label: string; start: number | ""; neg?: boolean }) {
  const { box, val, setVal, clash, take } = useKeptValue<string>({
    key: name, now: tidyAmount(String(start), neg), same: (a, b) => sameAmount(a, b, neg), tell: (v) => `${label}: ${v}`,
  });
  return (
    <>
      <label data-keep-own="" data-clash={clash !== null ? "1" : undefined}><FieldName req>{label}</FieldName>
        <input type="hidden" ref={box as React.Ref<HTMLInputElement>} />
        <AmountInput name={name} required maxLength={20} neg={neg} value={val} onValue={setVal} />
      </label>
      {clash !== null && <div className="wide"><ClashNote box={box} label={label} other={clash} onTake={take} /></div>}
    </>
  );
}
