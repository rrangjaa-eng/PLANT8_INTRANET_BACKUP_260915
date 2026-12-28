"use client";
import type { MouseEvent } from "react";
import { clashNoteName, clashText, takeName } from "@/lib/mergeMine";

/** 두 사람이 같은 칸을 다르게 고친 곳 아래에 붙는 말과 「그 값으로」 단추. 값을 부품이 쥔 칸에서 쓴다(폼의 보통 칸은 FormKeeper 가 같은 모양으로 붙인다) */
export function ClashNote({ other, onTake, label }: { other: string; onTake: () => void; /** 칸 이름(읽어 주는 프로그램용) */ label: string }) {
  // 누르면 이 안내가 단추째 사라진다: 초점을 잃지 않게 먼저 그 칸(묶음이면 첫 칸)으로 옮긴다
  const take = (e: MouseEvent<HTMLButtonElement>) => {
    e.currentTarget.closest("td, [data-keep-own]")?.querySelector<HTMLElement>("input:not([type=hidden]), select")?.focus();
    onTake();
  };
  return (
    <small className="clash-note" role="note" aria-label={clashNoteName(label)}>
      {clashText(other)}{" "}
      <button type="button" className="btn small" onClick={take} aria-label={takeName(label)}>그 값으로</button>
    </small>
  );
}
