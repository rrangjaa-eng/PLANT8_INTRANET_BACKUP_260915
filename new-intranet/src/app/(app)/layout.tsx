import { logoOf } from "@/lib/siteLogo";
import { SiteLogo } from "@/components/SiteLogo";
import Link from "next/link";
import { cookies } from "next/headers";
import { requireUser } from "@/lib/session";
import { isAdminTeam, isMgmt, whoLabel } from "@/lib/roles";
import { HOME } from "@/lib/home";
import { manualsFor } from "@/lib/manuals";
import { Icon } from "@/components/Icon";
import { NavLinks } from "@/components/NavLinks";
import { getSettings } from "@/lib/settings";
import { RailToggle } from "@/components/RailToggle";
import { TabBar } from "@/components/TabBar";
import { AwaitingCount } from "@/components/Awaiting";
import { logoutAction, logoutAllAction } from "../login/actions";
import { ActionForm } from "@/components/ActionForm";
import { FilePrune } from "@/components/FilePrune";
import { FileCancels } from "@/components/FileCancels";
import { LogoutButton } from "@/components/LogoutButton";
import { SiteNotes } from "@/components/SiteNotes";
import { siteNotes } from "@/lib/siteNotes";
import { DataEpoch } from "@/components/DataEpoch";
import { dataEpoch } from "@/lib/dataEpoch";
import { SearchBox } from "@/components/SearchBox";
import { BigToggle } from "@/components/BigToggle";

function Avatar({ size }: { size: number }) {
  return (
    <svg className="avatar" width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
      <circle cx="20" cy="20" r="20" fill="var(--face)" />
      <circle cx="20" cy="15" r="7" fill="var(--on-fill)" />
      <path d="M7 34c2-7 7-10 13-10s11 3 13 10a20 20 0 0 1-26 0z" fill="var(--on-fill)" />
    </svg>
  );
}

/** 옛 인트라넷(AdminLTE)과 같은 틀: 위 띠, 왼쪽 메뉴, 연한 바탕의 흰 상자 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const me = await requireUser();
  const mgmt = isMgmt(me);
  // 저장이 막힌 때(전환 예약·진행·멈춤, DB 되살리기)는 모든 화면 맨 위에 그 까닭을 띄운다. 긴 양식을 다 채운 뒤 저장을 눌러야 알지 않게.
  // 시험 기간 안내·관리팀 공지·예전 인트라넷 자료 시각도 같은 한 곳(lib/siteNotes)에서 온다. 열어 둔 뒤 바뀐 것은 SiteNotes 가 다시 묻는다
  const [{ siteShort, reserveOn, ...st }, notes, epoch] = await Promise.all([getSettings(), siteNotes(), dataEpoch()]);
  const jar = await cookies();
  const railCookie = jar.get("rail")?.value;
  const big = jar.get("big")?.value === "1";
  const rail = railCookie === "mini" ? "mini" : "wide";
  const items = [
    // 결재 대기와 캘린더는 한 메뉴에 둔다(12-30 사용자 결정). PC 메뉴에도 둔다: 목록은 처음에 올해만 보여 주므로, 해가 바뀌면 지난 해에 올라온 결재 건을 여기서 찾는다
    { href: "/inbox", label: "결재·일정", icon: "check" as const },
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
    ...(isAdminTeam(me) ? [{ href: "/settings", label: "시스템 설정", icon: "gear" as const }, { href: "/settings/audit", label: "변경 기록", icon: "clock" as const }] : []),
    // 「내 정보」는 모두 자기 것만 본다. 고치는 것은 관리팀만(12-28 사용자 결정 「내 것만 보게 하기」)
    { href: "/profile", label: "내 정보", icon: "idcard" as const },
  ];
  // 휴대폰 폭의 아래쪽 메뉴: 결재·조회에 쓰는 네 화면은 바로, 나머지는 「전체」에 모은다. PC 왼쪽 메뉴는 그대로다
  const tabs = [
    { href: "/inbox", label: "결재·일정", icon: "check" as const },
    { href: "/projects", label: "프로젝트", icon: "folder" as const },
    { href: "/payments", label: "페이먼트", icon: "pen" as const },
    { href: "/cards", label: "법인카드", icon: "card" as const },
  ];
  // 위 띠의 전체 찾기 칸이 휴대폰에는 없어 「전체」 메뉴에 둔다
  const more = [{ href: "/search", label: "통합 검색", icon: "search" as const }, ...items.filter((i) => !tabs.some((t) => t.href === i.href))];
  const manuals = manualsFor(me, reserveOn);
  const who = whoLabel(me);
  // 다른 PC·휴대폰에 켜 둔 로그인까지 모두 끊는다(동시-20). 동시 로그인 자체는 그대로 둔다
  const logoutAll = (
    <ActionForm action={logoutAllAction}>
      <LogoutButton className="all-out" title="이 기기와 다른 PC·휴대폰에서 모두 로그아웃합니다">모든 기기에서 로그아웃</LogoutButton>
    </ActionForm>
  );
  return (
    <AwaitingCount>
    {/* data-who: 지금 로그인한 사람. 입력 보관(FormKeeper)이 다른 사람이 적던 내용을 이 사람 화면에 채우지 않게 견준다(동시-19) */}
    <div className="shell" data-rail={rail} data-big={big ? "1" : undefined} data-who={me.neo_no}>
      <DataEpoch value={epoch} who={String(me.neo_no)} />
      {/* 키보드로 쓸 때 메뉴를 건너뛰고 본문으로 바로 간다 */}
      <a className="skip" href="#main">본문 바로가기</a>
      <header className="topbar">
        <Link className="logo" href={HOME}><span className="full"><SiteLogo logo={logoOf(st)} /></span><span className="short">{siteShort}</span></Link>
        <div className="bar">
          <RailToggle chosen={railCookie === "mini" || railCookie === "wide"} />
          <SearchBox />
          <BigToggle on={big} />
          {/* 휴대폰은 이름만, 자격은 「전체」 메뉴 맨 위에 */}
          <span className="who" title={who}><span className="full">{who}</span><span className="short">{me.neo_name}</span></span>
          <Avatar size={25} />
          <ActionForm action={logoutAction}>
            <LogoutButton>로그아웃</LogoutButton>
          </ActionForm>
          {/* 휴대폰은 자리가 좁아 「전체」 메뉴 맨 아래에 둔다 */}
          <div className="all-out-bar">{logoutAll}</div>
        </div>
      </header>
      <nav className="nav" aria-label="메뉴">
        <div className="user-panel">
          <Avatar size={45} />
          <b>{me.neo_name}</b>
        </div>
        <NavLinks items={items} />
        {manuals.map((m) => (
          <a key={m.href} className="manual-link" href={m.href} target="_blank" rel="noopener" title={`${m.label} (PDF, 새 탭)`}>
            <Icon of={m.icon} />
            <span className="label">{m.label}</span>
          </a>
        ))}
      </nav>
      <main className="main" id="main" tabIndex={-1}>
        <SiteNotes initial={notes}><FileCancels /><div className="box">{children}</div></SiteNotes>
      </main>
      <TabBar tabs={tabs} more={more} manuals={manuals.map(({ href, label, icon }) => ({ href, label, icon }))} who={who}>{logoutAll}</TabBar>
      <FilePrune />
    </div>
    </AwaitingCount>
  );
}
