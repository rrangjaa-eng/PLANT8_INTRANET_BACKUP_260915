"use client";
/**
 * 페이먼트 「삭제」. 함께 제외되는 증빙은 누르는 순간 화면에 보이는 것으로 알리고, 그 지문(_files)을 함께 보낸다:
 * 다른 기기에서 더 첨부한 것을 모른 채 지우지 않게 서버가 지금 붙은 것과 견준다(payments.deletePayment).
 */
import { useRef } from "react";
import { filesHold } from "@/lib/filesHold";
import { DelButton } from "./DelButton";

/** files: 서버가 화면을 그릴 때의 증빙 지문(body_files, 「개수:…」). 증빙 칸이 없는 목록에서 쓴다 */
const seenNow = (files: string) => filesHold.seen() ?? files;
export const delAsk = (message: string, files: string) => {
  const n = parseInt(seenNow(files), 10) || 0;
  return `${message}${n ? ` 첨부한 증빙 ${n}개도 함께 제외됩니다.` : ""}`;
};
export function PayDelButton({ message, files, label, what }: { message: string; files: string; label?: boolean; what?: string }) {
  const box = useRef<HTMLInputElement>(null);
  const ask = () => {
    if (box.current) box.current.value = seenNow(files);
    return delAsk(message, files);
  };
  return (
    <>
      <input ref={box} type="hidden" name="_files" defaultValue={files} />
      <DelButton message={ask} label={label} what={what} />
    </>
  );
}
