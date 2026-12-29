"use client";
/** 답을 확인하지 못한 올리기 취소(lib/cancels)를 인트라넷을 열 때와 연결이 돌아온 때 다시 보내고, 이미 첨부된 것은 알린다 */
import { useEffect, useState } from "react";
import { retryCancels } from "@/lib/cancels";

export function FileCancels() {
  const [late, setLate] = useState<string[]>([]);
  useEffect(() => {
    let on = true;
    const go = () => void retryCancels().then((got) => on && got.length && setLate((x) => [...new Set([...x, ...got])]));
    go();
    window.addEventListener("online", go);
    return () => {
      on = false;
      window.removeEventListener("online", go);
    };
  }, []);
  if (!late.length) return null;
  return (
    <div className="flash error noprint" role="alert">
      취소한 증빙이 이미 첨부되어 있었습니다: {late.map((n) => `「${n}」`).join(", ")}. 필요 없으면 그 페이먼트의 증빙 목록에서 제외해 주세요.{" "}
      <button type="button" className="btn small" onClick={() => setLate([])}>닫기</button>
    </div>
  );
}
