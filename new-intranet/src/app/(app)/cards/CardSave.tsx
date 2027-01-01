"use client";
import { useEffect, useRef, useState } from "react";
import { REFILLED } from "@/components/ActionForm";
import { saveLabel } from "@/lib/canDo";
import { tidyAmount } from "@/lib/money";

/** 어느 프로젝트에 얼마를 쓴 내역인가. 프로젝트 없는 사용이면 0 */
type Use = { event: number; money: string };

/**
 * 이대로 저장하면 팀장 승인이 풀리는가. 저장이 푸는 조건(repo/cards.reopenForCard)과 같다: 팀장 승인이 난 프로젝트의 실행가 합계가 달라질 때.
 * off: 실행가가 바뀌면 팀장 승인이 풀리는 프로젝트, was: 고치기 전 모습(새로 등록하면 없음)
 */
export const cardReopens = (off: number[], now: Use, was?: Use): boolean => {
  if (was && was.event === now.event) return was.money !== now.money && off.includes(now.event);
  return off.includes(now.event) || (!!was && off.includes(was.event));
};

/** 법인카드 저장 단추. 팀장 승인이 풀리는 저장이면 이름으로 미리 알린다 */
export function CardSave({ off, was }: { off: number[]; was?: Use }) {
  const at = useRef<HTMLButtonElement>(null);
  const [reopens, setReopens] = useState(false);
  useEffect(() => {
    const form = at.current?.form;
    if (!form || !off.length) return;
    const read = () => {
      const fd = new FormData(form); // 일반관리비·접대비면 프로젝트 칸이 꺼져 담기지 않는다
      setReopens(cardReopens(off, { event: Number(fd.get("event_num") ?? 0), money: tidyAmount(String(fd.get("used_money") ?? "")) }, was));
    };
    read();
    form.addEventListener("input", read);
    form.addEventListener("change", read);
    window.addEventListener(REFILLED, read);
    return () => { form.removeEventListener("input", read); form.removeEventListener("change", read); window.removeEventListener(REFILLED, read); };
  }, [off, was]);
  return (
    <>
      <button ref={at} className="btn primary" type="submit">{saveLabel(reopens, was ? "저장" : "등록")}</button>
      {!was && <button className="btn" type="submit" name="more" value="1">{saveLabel(reopens, "등록하고 이어서")}</button>}
    </>
  );
}
