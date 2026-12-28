"use client";
/** 페이먼트 「삭제」. 함께 제외되는 증빙 개수는 누르는 순간의 것으로 알린다: 화면을 연 뒤 첨부하거나 제외했을 수 있다 */
import { filesHold } from "@/lib/filesHold";
import { DelButton } from "./DelButton";

/** files: 서버가 화면을 그릴 때의 개수(증빙 칸이 없는 목록에서 쓴다) */
export const delAsk = (files: number) => {
  const n = filesHold.count() ?? files;
  return `페이먼트를 삭제하시겠습니까?${n ? ` 첨부한 증빙 ${n}개도 함께 제외됩니다.` : ""}`;
};
export function PayDelButton({ files, label, what }: { files: number; label?: boolean; what?: string }) {
  return <DelButton message={() => delAsk(files)} label={label} what={what} />;
}
