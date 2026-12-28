"use client";
import { OopsBody } from "@/components/OopsBody";
/** 서버 오류가 났을 때 영어 "Application error" 대신 보이는 화면 */
export default function ErrorPage({ error }: { error: Error & { digest?: string }; reset: () => void }) {
  return <div className="oops" data-oops=""><OopsBody error={error} /></div>;
}
