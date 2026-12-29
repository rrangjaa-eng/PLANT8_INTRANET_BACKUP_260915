"use client";
/** 보관 기간이 지난 증빙을 치우라고 서버에 알린다. 따로 보내는 요청이라 화면은 기다리지 않고, 못 해도 다음에 다시 하므로 답은 보지 않는다 */
import { useEffect } from "react";
import { FILE_HEADER } from "@/lib/fileKinds";

export function FilePrune() {
  useEffect(() => {
    fetch("/files/prune", { method: "POST", headers: { [FILE_HEADER]: "1" }, keepalive: true }).catch(() => {});
  }, []);
  return null;
}
