"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { CUTOVER_WATCH_MS, type CutoverWatch as Now } from "@/lib/cutoverWatch";

/**
 * 전환을 예약한 뒤 「완료」가 될 때까지 화면이 스스로 다시 묻는다(보이는 탭만). seen: 이 화면이 그린 상태. 달라졌으면 화면을 다시 그린다.
 * 못 물었으면(바꾸는 동안 서버가 답하지 않음·연결 끊김) 다음 차례에 다시 묻는다.
 */
export function CutoverWatch({ seen }: { seen: string }) {
  const router = useRouter();
  useEffect(() => {
    let off = false;
    const ask = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const r = await fetch("/settings/sync/status", { cache: "no-store" });
        if (!r.ok || !r.headers.get("content-type")?.includes("json")) return;
        const now = (await r.json()) as Now;
        if (!off && now.seen !== seen) router.refresh();
      } catch {
        /* 다음 차례에 다시 묻는다 */
      }
    };
    const t = setInterval(ask, CUTOVER_WATCH_MS);
    document.addEventListener("visibilitychange", ask);
    return () => {
      off = true;
      clearInterval(t);
      document.removeEventListener("visibilitychange", ask);
    };
  }, [seen, router]);
  return null;
}
