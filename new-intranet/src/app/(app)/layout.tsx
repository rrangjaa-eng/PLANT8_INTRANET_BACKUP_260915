import Link from "next/link";
import { cookies } from "next/headers";
import { requireUser } from "@/lib/session";
import { isAdminTeam, isMgmt } from "@/lib/roles";
import { NavLinks } from "@/components/NavLinks";
import { getSettings } from "@/lib/settings";
import { RailToggle } from "@/components/RailToggle";
import { TabBar } from "@/components/TabBar";
import { logoutAction, logoutAllAction } from "../login/actions";
import { ActionForm } from "@/components/ActionForm";
import { SaveBlock } from "@/components/SaveBlock";
import { savesBlocked } from "@/lib/cutover";

function Avatar({ size }: { size: number }) {
  return (
    <svg className="avatar" width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
      <circle cx="20" cy="20" r="20" fill="#d2d6de" />
      <circle cx="20" cy="15" r="7" fill="#fff" />
      <path d="M7 34c2-7 7-10 13-10s11 3 13 10a20 20 0 0 1-26 0z" fill="#fff" />
    </svg>
  );
}

/** 옛 인트라넷(AdminLTE 파란 스킨)과 같은 틀: 위 파란 바, 왼쪽 어두운 메뉴, 회색 바탕의 흰 상자 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const me = await requireUser();
  const mgmt = isMgmt(me);
  // 저장이 막힌 때(전환 예약·진행·멈춤, DB 되살리기)는 모든 화면 맨 위에 그 까닭을 띄운다. 긴 양식을 다 채운 뒤 저장을 눌러야 알지 않게.
  // 문구는 저장을 거절할 때와 같은 한 곳(savesBlocked)이다. 열어 둔 뒤 바뀐 것은 SaveBlock 이 다시 묻는다
  const [{ siteName, siteShort, reserveOn }, blocked] = await Promise.all([getSettings(), savesBlocked()]);
  const railCookie = (await cookies()).get("rail")?.value;
  const rail = railCookie === "mini" ? "mini" : "wide";
  const items = [
    // 결재 대기는 PC 메뉴에도 둔다: 목록은 처음에 올해만 보여 주므로, 해가 바뀌면 지난 해에 올라온 결재 건을 여기서 찾는다
    { href: "/inbox", label: "결재 대기", icon: "check" as const },
    { href: "/projects", label: "프로젝트", icon: "folder" as const },
    { href: "/payments", label: "페이먼트", icon: "pen" as const },
    { href: "/cards", label: "법인카드", icon: "card" as const },
    // 이월 후보는 관리팀만, 회계 원장 대조표는 관리팀·대표만
    ...(isAdminTeam(me) ? [{ href: "/projects/carry", label: "이월 후보", icon: "forward" as const }] : []),
    ...(mgmt ? [{ href: "/ledger", label: "회계 원장 대조표", icon: "table" as const }] : []),
    ...(mgmt ? [{ href: "/cards/master", label: "보유 법인카드", icon: "plus" as const }] : []),
    // 리저브 현황은 관리팀이 시스템 설정에서 메뉴를 열었을 때만(12-24 사용자 결정). 1단계는 관리팀이 적고 나머지는 보기만
    ...(reserveOn ? [{ href: "/reserve", label: "리저브 현황", icon: "wallet" as const }] : []),
    { href: "/clients", label: "클라이언트 등록", icon: "user" as const },
    { href: "/partners", label: "업체 등록", icon: "building" as const },
    // 「직원 현황」은 관리팀 계정만
    ...(isAdminTeam(me) ? [{ href: "/members", label: "직원 현황", icon: "users" as const }] : []),
    // 「내 정보」도 관리팀만 (다른 직원의 이름·비밀번호는 관리팀이 직원 현황에서 고친다)
    ...(isAdminTeam(me) ? [{ href: "/settings", label: "시스템 설정", icon: "gear" as const }, { href: "/settings/audit", label: "변경 기록", icon: "clock" as const }, { href: "/profile", label: "내 정보", icon: "idcard" as const }] : []),
  ];
  // 휴대폰 폭의 아래쪽 메뉴: 결재·조회에 쓰는 네 화면은 바로, 나머지는 「전체」에 모은다. PC 왼쪽 메뉴는 그대로다
  const tabs = [
    { href: "/inbox", label: "결재 대기", icon: "check" as const },
    { href: "/projects", label: "프로젝트", icon: "folder" as const },
    { href: "/payments", label: "페이먼트", icon: "pen" as const },
    { href: "/cards", label: "법인카드", icon: "card" as const },
  ];
  const more = items.filter((i) => !tabs.some((t) => t.href === i.href));
  return (
    // data-who: 지금 로그인한 사람. 입력 보관(FormKeeper)이 다른 사람이 적던 내용을 이 사람 화면에 채우지 않게 견준다(동시-19)
    <div className="shell" data-rail={rail} data-who={me.neo_no}>
      {/* 키보드로 쓸 때 메뉴를 건너뛰고 본문으로 바로 간다 */}
      <a className="skip" href="#main">본문 바로가기</a>
      <header className="topbar">
        <Link className="logo" href="/projects"><span className="full">{siteName}</span><span className="short">{siteShort}</span></Link>
        <div className="bar">
          <RailToggle chosen={railCookie === "mini" || railCookie === "wide"} />
          <span className="who">{me.neo_name}님 로그인하였습니다</span>
          <Avatar size={25} />
          <ActionForm action={logoutAction}>
            <button type="submit">로그아웃</button>
          </ActionForm>
          {/* 다른 PC·휴대폰에 켜 둔 로그인까지 모두 끊는다(동시-20). 동시 로그인 자체는 그대로 둔다 */}
          <ActionForm action={logoutAllAction}>
            <button type="submit" className="all-out" title="다른 PC·휴대폰에 켜 둔 로그인까지 모두 끊습니다">모든 기기에서 로그아웃</button>
          </ActionForm>
        </div>
      </header>
      <nav className="nav" aria-label="메뉴">
        <div className="user-panel">
          <Avatar size={45} />
          <b>{me.neo_name}</b>
        </div>
        <NavLinks items={items} />
      </nav>
      <main className="main" id="main" tabIndex={-1}>
        <SaveBlock initial={blocked} />
        <div className="box">{children}</div>
      </main>
      <TabBar tabs={tabs} more={more} />
    </div>
  );
}
