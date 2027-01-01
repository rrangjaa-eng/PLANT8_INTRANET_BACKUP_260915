"use client";
import { useUnsavedCount } from "./unsavedRows";

/** 표에 저장하지 않은 항목이 있는 동안 안의 단추를 막는다 */
export function SavedOnly({ children }: { children: React.ReactNode }) {
  return <fieldset className="btnbar request-bar noprint" disabled={useUnsavedCount() > 0}>{children}</fieldset>;
}
