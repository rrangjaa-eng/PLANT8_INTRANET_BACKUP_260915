import { clashText } from "@/lib/mergeMine";

/** 두 사람이 같은 칸을 다르게 고친 곳 아래에 붙는 말과 「그 값으로」 단추. 값을 부품이 쥔 칸에서 쓴다(폼의 보통 칸은 FormKeeper 가 같은 모양으로 붙인다) */
export function ClashNote({ other, onTake, label }: { other: string; onTake: () => void; /** 칸 이름(읽어 주는 프로그램용) */ label: string }) {
  return (
    <small className="clash-note" role="note">
      {clashText(other)}{" "}
      <button type="button" className="btn small" onClick={onTake} aria-label={`${label}: 다른 사람이 저장한 값으로`}>그 값으로</button>
    </small>
  );
}
