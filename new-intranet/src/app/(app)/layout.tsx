import Link from "next/link";
import { requireUser } from "@/lib/session";
import { isMgmt } from "@/lib/roles";
import { logoutAction } from "../login/actions";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const me = await requireUser();
  const mgmt = isMgmt(me);
  return (
    <div className="shell">
      <nav className="nav" aria-label="메뉴">
        <div className="brand">PLANT8 인트라넷</div>
        <Link href="/projects">프로젝트</Link>
        <Link href="/payments">페이먼트</Link>
        <Link href="/cards">법인카드</Link>
        {mgmt && <Link href="/cards/master">보유 법인카드</Link>}
        <div className="sep" />
        <Link href="/clients">클라이언트 등록</Link>
        <Link href="/partners">업체 등록</Link>
        {mgmt && <Link href="/members">직원 현황</Link>}
        <Link href="/profile">내 정보 수정</Link>
        <div className="me">
          {me.neo_name} · {me.neo_subteam}
          <form action={logoutAction}>
            <button type="submit">로그아웃</button>
          </form>
        </div>
      </nav>
      <main className="main">{children}</main>
    </div>
  );
}
