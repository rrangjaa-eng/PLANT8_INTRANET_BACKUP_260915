"use client";
import { useSyncExternalStore } from "react";

/**
 * 다시 채우지 못한 내용 알림. 적던 자료를 그사이 다른 사람이 지웠거나 승인으로 잠가 넣을 칸이 없으면, 적던 내용을 말없이 버리지 않고 여기 남겨 옮겨 적을 수 있게 한다(4차 검토 6·8).
 * 적는 곳: 되채우기(FormKeeper)와 표의 줄(LineCells·NewLineRows, 줄이 화면에서 빠질 때).
 * owner: 적은 쪽. 같은 쪽이 다시 부르면 바꿔 적고, 빈 목록이면 지운다(늦게 칸이 생겨 채웠을 때).
 */
const left = new Map<unknown, string[]>();
const hear = new Set<() => void>();
let list: readonly string[] = [];
const NONE: readonly string[] = [];

export function leave(owner: unknown, texts: string[]) {
  if (!texts.length && !left.has(owner)) return;
  if (texts.length) left.set(owner, texts);
  else left.delete(owner);
  // 같은 줄을 두 곳(되채우기·줄이 빠질 때)이 함께 알리므로 글이 같으면 한 번만 보인다
  const next = [...new Set([...left.values()].flat())];
  if (next.join("\n") === list.join("\n")) return;
  list = next;
  hear.forEach((f) => f());
}
export function clearLeft() {
  [...left.keys()].forEach((k) => leave(k, []));
}

/**
 * 지금 보낸 삭제가 지우는 덩어리의 이름(삭제 폼의 data-drops). 내가 지운 줄에 적던 것은 알리지 않는다.
 * 보낸 것만으로 지운 줄로 치지 않고 완료 안내(msg)로 돌아왔을 때만 그렇게 본다: 그사이 결재가 진행돼 삭제가 거절됐는데도 적던 것이 말없이 사라졌다(5차 검토 10).
 */
let dropping = "";
export const setDropping = (key: string) => { dropping = key; };
export const isDropping = (key: string) => key === dropping;
export const dropped = (key: string) => isDropping(key) && new URLSearchParams(location.search).has("msg");

export function LeftOver() {
  const texts = useSyncExternalStore((f) => { hear.add(f); return () => { hear.delete(f); }; }, () => list, () => NONE);
  if (!texts.length) return null;
  return (
    <div className="row-toast flash error left-over" role="alert">
      <b>적던 내용 가운데 다시 채우지 못한 것이 있습니다.</b> 그사이 자료가 지워졌거나 잠겨 넣을 칸이 없습니다. 필요하면 아래 내용을 옮겨 적은 뒤 닫아 주세요.
      <ul>{texts.map((t) => <li key={t}>{t}</li>)}</ul>
      <button type="button" className="btn small" onClick={clearLeft}>닫기</button>
    </div>
  );
}
