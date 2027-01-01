import Link from "next/link";
import { LinkWait } from "@/components/LinkWait";
import type { Db } from "@/lib/db";
import { daysText } from "@/lib/leaveRules";
import { PAPER_TITLE } from "@/lib/leavePromo";
import { dotDate } from "@/lib/leaveText";
import { gotDate, myPapers } from "@/lib/repo/leavePromo";
import type { Member } from "@/lib/roles";
import { AskDays } from "./AskDays";

/** 「내 연차」 위에 얹는 받은 사용촉진 문서. 할 일이 있는 문서가 없으면 아무것도 보이지 않는다 */
export async function PromoNotice({ me, c }: { me: Pick<Member, "neo_id">; c?: Db }) {
  const papers = await myPapers(me, c), list = papers.flatMap((p) => {
    const at = `/leave/papers/${p.id}`, title = PAPER_TITLE[p.step];
    if (!gotDate(p)) return [{ id: p.id, title, text: `${dotDate(p.sent_at!.slice(0, 10))} 받은 문서`, href: at, go: "확인", hot: true }];
    if (p.undecided > 0) return [{ id: p.id, title: "연차 사용계획서", text: `${daysText(p.undecided)} · ${p.late ? `회신 기한 ${dotDate(p.reply!)} 지남` : `${dotDate(p.reply!)}까지`}`, href: `${at}?doc=plan`, go: p.plan_at ? "날짜 추가" : "작성", hot: true }];
    if (p.missed > 0) return [{ id: p.id, title: "연차 사용계획서", text: `미사용 ${daysText(p.missed)}`, href: p.step === 1 ? `${at}?doc=plan` : at, go: p.step === 1 ? "날짜 변경" : "보기", hot: true }];
    return [{ id: p.id, title: p.plan_at ? "연차 사용계획서" : title, text: `${dotDate((p.plan_at ?? p.sent_at!).slice(0, 10))} ${p.plan_at ? "제출" : "받은 문서"}`, href: p.plan_at ? `${at}?doc=plan` : at, go: "보기", hot: false }];
  });
  if (!list.length) return null;
  return (
    <div className="panel">
      {list.map((x) => <div key={x.id} className="head"><div className="inline"><b>{x.title}</b><span className={x.hot ? "chip info" : "muted"}>{x.text}</span></div><Link className={x.hot ? "btn primary" : "btn"} href={x.href}>{x.go}<LinkWait /></Link></div>)}
      <AskDays asks={papers.flatMap((p) => p.asks)} />
    </div>
  );
}
