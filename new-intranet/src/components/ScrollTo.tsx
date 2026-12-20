"use client";
import { useEffect } from "react";

/** 저장한 뒤 돌아왔을 때 그 묶음이 보이게 화면을 옮긴다 (서버가 보낸 주소에는 #자리가 붙지 않는다) */
export function ScrollTo({ id }: { id: string }) {
  useEffect(() => {
    if (id) document.getElementById(id)?.scrollIntoView({ block: "start" });
  }, [id]);
  return null;
}
