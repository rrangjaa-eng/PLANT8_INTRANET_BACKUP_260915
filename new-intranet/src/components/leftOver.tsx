"use client";
import { Fragment, useSyncExternalStore } from "react";
import { Toast } from "./Toast";

/**
 * 다시 채우지 못한 내용 알림. 적던 자료를 그사이 다른 사람이 지웠거나 승인으로 잠가 넣을 칸이 없으면, 적던 내용을 말없이 버리지 않고 여기 남겨 옮겨 적을 수 있게 한다(4차 검토 6·8).
 * 적는 곳: 되채우기(FormKeeper), 딸린 것이 바뀐 덩어리(keepGroup), 팝업이 넘긴 것(Pop).
 * owner: 적은 쪽. 같은 쪽이 다시 부르면 바꿔 적고, 빈 목록이면 지운다(늦게 칸이 생겨 채웠을 때).
 * 글이 같아도 합치지 않는다: 서로 다른 항목일 수 있다(5차 검토 63).
 */
/** gone: 넣을 칸이 없어졌다, old: 보관한 것이 옛 버전 꼴이거나 오래됐다 */
export type Why = "gone" | "old";
const WHY: Record<Why, string> = {
  gone: "지금 화면에 넣을 칸이 없습니다(그사이 지워졌거나 잠겼거나, 목록의 다른 쪽으로 넘어갔습니다).",
  old: "화면이 새 버전으로 바뀌었거나 적은 지 두 시간이 지나 다시 채우지 않았습니다.",
};
type Left = { why: Why; texts: readonly string[] };
const left = new Map<unknown, Left>();
const hear = new Set<() => void>();
let list: readonly Left[] = [];
const NONE: readonly Left[] = [];

export function leave(owner: unknown, texts: string[], why: Why = "gone") {
  const was = left.get(owner);
  if (texts.length ? was?.why === why && was.texts.join("\n") === texts.join("\n") : !was) return;
  if (texts.length) left.set(owner, { why, texts });
  else left.delete(owner);
  list = [...left.values()];
  hear.forEach((f) => f());
}
export function clearLeft() {
  [...left.keys()].forEach((k) => leave(k, []));
}
/** 지금 남아 있는 것 (팝업이 닫히며 원래 창에 넘긴다) */
export const leftNow = () => list;

export function LeftOver() {
  const now = useSyncExternalStore((f) => { hear.add(f); return () => { hear.delete(f); }; }, () => list, () => NONE);
  if (!now.length) return null;
  return (
    <Toast tone="error" className="left-over">
      <b>적던 내용 가운데 다시 채우지 못한 것이 있습니다.</b>
      {(["gone", "old"] as const).map((why) => {
        const texts = now.filter((x) => x.why === why).flatMap((x) => x.texts);
        return texts.length > 0 && <Fragment key={why}> {WHY[why]}<ul>{texts.map((t, i) => <li key={i}>{t}</li>)}</ul></Fragment>;
      })}
      필요하면 옮겨 적은 뒤 닫아 주세요.{" "}
      <button type="button" className="btn small" onClick={clearLeft}>닫기</button>
    </Toast>
  );
}
