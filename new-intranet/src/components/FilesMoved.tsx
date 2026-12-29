"use client";
/** 「마지막 저장」·「반려 뒤 바뀐 것」 옆: 이 화면에서 증빙을 바꾸면 그 두 곳은 화면을 그릴 때의 내용이라 옛것이다. 그렇다고 알린다 */
import { useSyncExternalStore } from "react";
import { filesHold } from "@/lib/filesHold";

export function FilesMoved() {
  const moved = useSyncExternalStore(filesHold.on, filesHold.moved, () => false);
  return moved ? <p className="muted noprint" role="note">증빙을 바꾸기 전 내용입니다. 화면을 새로 불러오면 바뀝니다.</p> : null;
}
