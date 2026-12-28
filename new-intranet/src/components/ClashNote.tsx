import { clashText } from "@/lib/mergeMine";

/**
 * 두 사람이 같은 칸을 다르게 고친 곳 아래에 붙는 말과 「그 값으로」 단추. 값을 부품이 쥔 칸에서 쓴다(폼의 보통 칸은 FormKeeper 가 같은 모양으로 붙인다).
 * 칸은 aria-describedby 로 id 를 가리킨다: 읽어 주는 프로그램이 칸에서 다른 사람의 값을 함께 읽고, 「그 값으로」를 누른 뒤 단추가 사라져도 그 칸으로 돌아간다
 */
export function ClashNote({ id, other, onTake, label }: { id: string; other: string; onTake: () => void; /** 칸 이름(읽어 주는 프로그램용) */ label: string }) {
  const take = () => {
    const cell = document.querySelector<HTMLElement>(`[aria-describedby="${id}"]`);
    onTake();
    cell?.focus();
  };
  return (
    <small className="clash-note" role="note" id={id}>
      {clashText(other)}{" "}
      <button type="button" className="btn small" onClick={take} aria-label={`${label}: 다른 사람이 저장한 값으로`}>그 값으로</button>
    </small>
  );
}
