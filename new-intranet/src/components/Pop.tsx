"use client";
import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";

/**
 * 예전 인트라넷처럼 완료보고서·지급요청서를 작은 새 창(팝업)으로 연다 (사용자 결정 2026-11-25).
 * 크기는 예전 그대로: 완료보고서 1200×1000, 지급요청서 1000×1000, 스크롤 있음.
 *  - 팝업 창은 이름이 p8pop_ 로 시작한다. 그 창에서는 왼쪽 메뉴·위쪽 띠를 숨기고 「닫기」를 보여 준다(layout 의 머리 스크립트 + CSS).
 *  - 팝업을 닫으면 원래 화면을 새로 읽어 상태(임시저장·승인 등)가 바로 보인다.
 *  - 브라우저가 팝업을 막으면 같은 창에서 연다(아무 일도 안 일어나는 것보다 낫다).
 */
const SIZE = { pay: "width=1000,height=1000", report: "width=1200,height=1000" } as const;
export type PopKind = keyof typeof SIZE;
const POP = /^p8pop_/;
/** 팝업 안에서 보여도 되는 화면 */
const POP_PAGE = /^\/payments\/request$|^\/projects\/\d+\/preview$/;

function openPop(url: string, kind: PopKind) {
  return window.open(url, `p8pop_${kind}`, `${SIZE[kind]},scrollbars=yes,resizable=yes`);
}

function watch(w: Window, done: () => void) {
  const t = window.setInterval(() => {
    if (w.closed) {
      window.clearInterval(t);
      done();
    }
  }, 500);
}

export function PopLink({ href, kind, className, title, children }: { href: string; kind: PopKind; className?: string; title?: string; children: React.ReactNode }) {
  const router = useRouter();
  return (
    <a
      href={href}
      className={className}
      title={title}
      data-pop=""
      onClick={(e) => {
        if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
        if (POP.test(window.name)) return; // 팝업 안에서는 그 창에서 그대로 연다
        if (window.matchMedia("(max-width: 760px)").matches) return; // 휴대폰 폭에서는 새 창 없이 이 화면에서 연다(뒤로 가기로 돌아온다)
        const w = openPop(href, kind);
        if (!w) return; // 팝업이 막히면 같은 창에서 연다
        e.preventDefault();
        w.focus();
        watch(w, () => router.refresh());
      }}
    >
      {children}
    </a>
  );
}

/** GET 양식(묶음 지급요청)을 팝업으로 보낸다 */
export function PopForm({ formId, kind }: { formId: string; kind: PopKind }) {
  const router = useRouter();
  useEffect(() => {
    const form = document.getElementById(formId) as HTMLFormElement | null;
    if (!form) return;
    const onSubmit = () => {
      if (POP.test(window.name)) return;
      if (![...new FormData(form).keys()].length) return; // 아무것도 안 골랐으면 창을 띄우지 않고 이 화면에서 안내한다
      const w = openPop("about:blank", kind);
      if (!w) {
        form.removeAttribute("target");
        return;
      }
      form.target = `p8pop_${kind}`;
      watch(w, () => router.refresh());
    };
    form.addEventListener("submit", onSubmit);
    return () => form.removeEventListener("submit", onSubmit);
  }, [formId, kind, router]);
  return null;
}

/** 팝업에서만 보이는 닫기 단추 */
export function PopClose() {
  return <button type="button" className="btn pop-only" onClick={() => window.close()}>닫기</button>;
}

/**
 * 팝업 창이 팝업용이 아닌 화면(삭제 뒤 목록, 안내와 함께 돌아간 줄 화면 등)으로 넘어가면
 * 그 주소를 원래 창에서 열고 팝업은 닫는다. 원래 창이 없으면 보통 창으로 되돌린다.
 */
export function PopBridge() {
  const pathname = usePathname();
  useEffect(() => {
    if (!POP.test(window.name) || POP_PAGE.test(pathname)) return;
    let moved = false;
    try {
      if (window.opener && !window.opener.closed && window.opener.location.origin === location.origin) {
        window.opener.location.href = location.href;
        moved = true;
      }
    } catch {
      moved = false;
    }
    if (moved) window.close();
    else {
      window.name = "";
      delete document.documentElement.dataset.pop;
    }
  }, [pathname]);
  return null;
}
