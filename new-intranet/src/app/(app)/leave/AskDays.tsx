import Link from "next/link";
import { LinkWait } from "@/components/LinkWait";
import { askHref, type AskSpan } from "@/lib/leavePromo";
import { daysText } from "@/lib/leaveRules";
import { periodText } from "@/lib/leaveText";

/** 사용계획서와 회사 지정일의 날짜마다 「이 날짜로 신청」: 그 날짜가 채워진 신청 창을 연다. 연차 첫 화면과 문서 화면이 함께 쓴다 */
export function AskDays({ asks }: { asks: readonly AskSpan[] }) {
  return asks.map((s) => {
    const when = `${periodText(s.from, s.to)} (${daysText(s.q)})`;
    return <div key={`${s.from}${s.kind}`} className="head mt8"><span>{when}</span><Link className="btn" href={askHref(s)} aria-label={`${when} 이 날짜로 신청`}>이 날짜로 신청<LinkWait /></Link></div>;
  });
}
