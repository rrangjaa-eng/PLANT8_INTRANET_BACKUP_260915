import { won } from "@/lib/money";
import type { Main, Plan } from "@/lib/homeBand";

/** 결재·일정(첫 메뉴)의 메인 카드: 왼쪽은 지금 처리할 금액, 오른쪽은 다가오는 일정. 강한 색은 이 카드 하나에만 쓴다(사용자 결정 01-01 14:11·16:55) */
export function HomeBand({ main, plans }: { main: Main; plans: readonly Plan[] }) {
  return (
    <div className="home-band noprint">
      <div className="hb-main">
        <div>{main.label}<em>{main.n}건</em></div>
        <strong>{won(main.sum)}<small>원</small></strong>
        {(main.sub || main.go) && <div className="hb-sub">{main.sub}{main.go && <a href={`#${main.go.to}`}>{main.go.text} <span aria-hidden="true">↓</span></a>}</div>}
      </div>
      <div className="hb-plan">
        <h2>다가오는 일정</h2>
        {plans.length ? (
          <ul>{plans.map((p) => <li key={p.key}><b>{p.day}</b> {p.wd}<i>{p.kind}</i><span>{p.text}</span><strong>{p.at}</strong></li>)}</ul>
        ) : <p>예정된 일정이 없습니다.</p>}
      </div>
    </div>
  );
}
