"use client";
import { closeDialog, openDialog } from "@/lib/browser";
import { PHONE_QUERY } from "@/lib/breakpoints";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Fragment, useEffect, useRef, useState } from "react";
import { ICON } from "@/lib/icons";
import { Icon } from "./Icon";
import { LinkWait } from "./LinkWait";
import { AwaitingBadge } from "./Awaiting";

type Item = { href: string; label: string; icon: keyof typeof ICON };

/**
 * 휴대폰 폭(760px 이하)에서만 보이는 아래쪽 메뉴. 자주 쓰는 화면(tabs)은 바로, 나머지(more)는 「전체」를 눌러 연다.
 * PC 폭에서는 CSS가 통째로 숨기고 왼쪽 메뉴를 그대로 쓴다.
 * 「전체」 창은 브라우저 기본 대화창(dialog, showModal)이다: 열면 초점이 창 안 첫 메뉴로 가고, 창 뒤 화면은 눌리거나
 * 읽히지 않으며, Esc 로 닫히고, 닫으면 초점이 「전체」 단추로 돌아온다. 예전엔 div 라 키보드·화면 읽기 초점이 창 뒤에 남았다.
 */
export function TabBar({ tabs, more, manuals, who }: {
  tabs: Item[];
  more: Item[];
  /** 사용설명서 등 안내 문서(lib/manuals) */
  manuals: (Item & { group?: string })[];
  /** 「김○○, 기획1팀, 팀장」 */
  who: string;
}) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const dlg = useRef<HTMLDialogElement>(null);
  // 다른 화면으로 넘어가면 「전체」 창을 닫는다. 같은 화면에서 조건만 바뀌는 메뉴(「결재 대기」 탭 등)는 경로가 그대로라,
  // 넘어가기가 끝나면(주소의 조건이 바뀌면) 닫는다
  const params = useSearchParams();
  const query = params.toString();
  /** 지금 보고 있는 화면의 메뉴를 다시 누르면 주소가 그대로라 위에서 닫히지 않는다: 누를 때 닫는다 */
  const isHere = (href: string) => {
    const [p, q = ""] = href.split("?");
    const want = new URLSearchParams(q);
    return p === path && want.size === params.size && [...want].every(([k, v]) => params.get(k) === v);
  };
  useEffect(() => setOpen(false), [path, query]);
  // 창을 여닫는 것은 브라우저 대화창에 맡긴다(초점 옮기기·뒤 화면 막기·Esc·초점 돌려주기)
  useEffect(() => {
    const d = dlg.current;
    if (!d) return;
    if (open) openDialog(d);
    else closeDialog(d);
    if (!open) return;
    // 창을 연 채 PC 폭으로 넓히면 창이 CSS로 숨겨져도 뒤 화면이 막힌 채 남으므로 닫는다
    const mq = window.matchMedia(PHONE_QUERY);
    const onWide = () => { if (!mq.matches) setOpen(false); };
    mq.addEventListener("change", onWide);
    return () => mq.removeEventListener("change", onWide);
  }, [open]);
  const cur = [...tabs, ...more]
    .filter((i) => path === i.href || path.startsWith(i.href + "/"))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;
  const inMore = more.some((i) => i.href === cur);
  return (
    <>
      {/* 창 밖(어두운 곳)을 누르면 닫는다: 그 자리를 누르면 대화창 자신이 눌린다. Esc 등으로 닫히면 onClose 가 상태를 맞춘다 */}
      <dialog ref={dlg} className="tab-sheet" aria-label="전체 메뉴" onClose={() => setOpen(false)} onClick={(e) => { if (e.target === e.currentTarget) setOpen(false); }}>
        <ul>
          <li className="who">{who}</li>
          {more.map((i) => (
            <li key={i.href} className={i.href === cur ? "on" : undefined}>
              <Link href={i.href} aria-current={i.href === cur ? "page" : undefined} onClick={() => { if (isHere(i.href)) setOpen(false); }}>
                <Icon of={i.icon} />
                {i.label}
                <AwaitingBadge href={i.href} />
                <LinkWait />
              </Link>
            </li>
          ))}
          {/* 사용설명서 등 안내 문서는 PDF 라 새 탭으로 연다 */}
          {manuals.map((m, i) => (
            <Fragment key={m.href}>
              {m.group && m.group !== manuals[i - 1]?.group ? <li className="group">{m.group}</li> : null}
              <li className={m.group ? "sub" : undefined}>
                <a href={m.href} target="_blank" rel="noopener">
                  <Icon of={m.icon} />
                  {m.label}
                </a>
              </li>
            </Fragment>
          ))}
        </ul>
      </dialog>
      <nav className="tabbar" aria-label="아래쪽 메뉴">
        {tabs.map((i) => (
          <Link key={i.href} href={i.href} className={!open && i.href === cur ? "on" : undefined} aria-current={i.href === cur ? "page" : undefined}>
            <Icon of={i.icon} />
            <span>{i.label}</span>
            <AwaitingBadge href={i.href} />
            <LinkWait />
          </Link>
        ))}
        {more.length > 0 && (
          <button type="button" className={open || inMore ? "on" : undefined} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            <Icon of="menu" />
            <span>전체</span>
            {/* 숫자가 붙는 메뉴가 「전체」 안에 있으면 여기에도 붙인다: 열어 보지 않으면 모른다 */}
            {more.map((i) => <AwaitingBadge key={i.href} href={i.href} />)}
          </button>
        )}
      </nav>
    </>
  );
}
