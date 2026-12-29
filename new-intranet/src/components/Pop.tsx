"use client";
import { OWN_DUE, OWN_SEEN } from "@/lib/formMatch";
import { PHONE_QUERY } from "@/lib/breakpoints";
import { useEffect, useRef, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { groupPickProblem } from "@/lib/rules";
import { AWAITING_CHANGED } from "./Awaiting";
import { listen } from "./formDom";
import { clearLeft, leaveFromPop, leftNow } from "./leftOver";
import { Toast } from "./Toast";

/**
 * 예전 인트라넷처럼 완료보고서·지급요청서를 작은 새 창(팝업)으로 연다.
 * 크기는 예전 그대로: 완료보고서 1200×1000, 지급요청서 1000×1000, 스크롤 있음.
 *  - 팝업 창은 이름이 p8pop_ 로 시작한다. 그 창에서는 왼쪽 메뉴·위쪽 띠를 숨기고 「닫기」를 보여 준다(layout 의 머리 스크립트 + CSS).
 *  - 팝업을 닫으면 원래 화면과 메뉴의 결재 대기 건수를 새로 읽어 상태(임시저장·승인 등)가 바로 보인다. 닫힌 것은 팝업이 알린다(POP_CLOSED). 예전엔 연 쪽이 0.5초마다 지켜봐,
 *    그사이 원래 화면을 새로 고치면 지켜보던 것이 사라져 목록이 새로 읽히지 않았다(5차 검토 78).
 *  - 브라우저가 팝업을 막으면 같은 창에서 연다(아무 일도 안 일어나는 것보다 낫다).
 *  - 창 이름은 건마다 다르다(결정 2026-12-28 동시-18): 예전엔 종류마다 하나(p8pop_pay)라, 페이먼트 두 건을 차례로 열면
 *    뒤 건이 앞 창을 덮어 앞 창에 적던 내용이 말없이 사라졌다. 같은 건을 다시 누르면 이미 열린 그 창을 앞으로 가져온다(다시 읽지 않음).
 */
const SIZE = { pay: "width=1000,height=1000", report: "width=1200,height=1000" } as const;
export type PopKind = keyof typeof SIZE;
const POP = /^p8pop_/;
/**
 * 팝업 안에서 보여도 되는 화면. 로그인도 이 창에서 마친다: 저장하다 로그인이 풀리면 적던 내용은 이 창의 보관함(sessionStorage)에만 있어,
 * 예전처럼 로그인 화면을 원래 창으로 넘기고 닫으면 다시 채울 수 없었다. 로그인하면 하던 화면(next)으로 이 창에서 돌아온다
 */
export const POP_PAGE = /^\/payments\/request$|^\/projects\/\d+\/preview$|^\/login$/;

/** 건마다 다른 창 이름: p8pop_<종류>_<건 열쇠의 짧은 지문>. 열쇠는 링크 주소, 묶음 페이먼트는 고른 줄 번호들 */
export function popName(kind: PopKind, key: string): string {
  let h = 0x811c9dc5; // FNV-1a 32비트: 같은 열쇠는 늘 같은 이름
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193) >>> 0;
  return `p8pop_${kind}_${h.toString(36)}`;
}

/**
 * 그 건의 창을 연다. 이미 열려 있으면(같은 건을 다시 누름) 다시 읽지 않고 그 창을 돌려준다(fresh=false): 적던 내용이 그대로 남는다.
 * url 이 없으면(양식을 보낼 창) 빈 창만 연다.
 */
function openPop(kind: PopKind, key: string, url?: string): { w: Window; fresh: boolean } | null {
  const w = window.open("", popName(kind, key), `${SIZE[kind]},scrollbars=yes,resizable=yes`);
  if (!w) return null;
  let blank = true;
  try {
    blank = w.location.href === "about:blank";
  } catch {
    blank = true;
  }
  if (blank && url) w.location.href = url;
  return { w, fresh: blank };
}

/** 팝업이 원래 창에 알리는 것: 창이 닫혔다, 안내와 함께 팝업용이 아닌 화면으로 돌아왔다 */
const POP_CLOSED = "p8:popclosed";
const POP_BACK = "p8:popback";
type Back = { msg: string; error: string; left: ReturnType<typeof leftNow> };
/** 원래 창에 알린다. 원래 창이 받았으면 true (그 창에 듣는 곳이 없거나 다른 사이트로 옮겼으면 false). 창이 달라도 읽을 수 있게 글자로 보낸다 */
function tellOpener(type: string, detail = ""): boolean {
  try {
    const o = window.opener as (Window & typeof globalThis) | null;
    if (!o || o.closed || o.location.origin !== location.origin) return false;
    return !o.dispatchEvent(new o.CustomEvent(type, { detail, cancelable: true }));
  } catch {
    return false;
  }
}

/** 팝업용 링크가 정말 새 창으로 열리는가. 팝업 안이나 휴대폰 폭에서는 이 화면이 그 주소로 옮겨 간다: 떠날까요 보호(InputGuard)도 이것을 본다 */
export const popsOut = () => !POP.test(window.name) && !window.matchMedia(PHONE_QUERY).matches;

export function PopLink({ href, kind, className, title, children }: { href: string; kind: PopKind; className?: string; title?: string; children: React.ReactNode }) {
  return (
    <a
      href={href}
      className={className}
      title={title}
      data-pop=""
      onClick={(e) => {
        if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
        if (!popsOut()) return; // 팝업 안이나 휴대폰 폭에서는 새 창 없이 이 화면에서 연다(뒤로 가기로 돌아온다)
        const o = openPop(kind, href, href);
        if (!o) return; // 팝업이 막히면 같은 창에서 연다
        e.preventDefault();
        o.w.focus();
      }}
    >
      {children}
    </a>
  );
}

/**
 * GET 양식(묶음 지급요청)을 팝업으로 보낸다.
 * 창을 띄워 봐야 바로 닫힐 경우(묶을 수 있는 줄이 없거나 groupPickProblem 에 걸림)는 창을 띄우지 않고 이 자리에서 까닭을 알려 준다.
 * 선택 칸에는 name="line" 과 저장된 업체명 data-co 가 있어야 한다.
 */
export function PopForm({ formId, kind }: { formId: string; kind: PopKind }) {
  const [warn, setWarn] = useState("");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const form = document.getElementById(formId) as HTMLFormElement | null;
    if (!form) return;
    const onSubmit = (e: SubmitEvent) => {
      const all = [...form.querySelectorAll<HTMLInputElement>('input[type="checkbox"][name="line"]')];
      const picked = all.filter((x) => x.checked);
      // 묶음 규칙은 서버와 같은 함수(rules.ts groupPickProblem)로 본다
      const why = !all.length
        ? "묶어서 페이먼트로 올릴 수 있는 항목이 없습니다. 표 맨 왼쪽 「선택」 칸에 체크 상자가 있는 항목만 묶을 수 있습니다."
        : groupPickProblem(picked.map((x) => x.dataset.co));
      if (why) {
        e.preventDefault();
        setWarn(why);
        // 단추는 표 아래, 안내는 표 위에 있으므로 안내가 보이게 올려 준다
        window.requestAnimationFrame(() => box.current?.scrollIntoView({ block: "center", behavior: "smooth" }));
        return;
      }
      setWarn("");
      form.removeAttribute("target");
      if (POP.test(window.name)) return;
      if (window.matchMedia(PHONE_QUERY).matches) return; // 휴대폰 폭에서는 새 창 없이 이 화면에서 연다
      // 같은 줄들을 고른 묶음은 같은 창: 이미 열려 있으면 다시 보내지 않고 그 창을 앞으로 가져온다
      const key = `${form.action}?${picked.map((x) => x.value).sort().join(",")}`;
      const o = openPop(kind, key);
      if (!o) return; // 팝업이 막히면 같은 창에서 연다
      if (!o.fresh) {
        e.preventDefault();
        o.w.focus();
        return;
      }
      form.target = popName(kind, key);
    };
    form.addEventListener("submit", onSubmit);
    return () => form.removeEventListener("submit", onSubmit);
  }, [formId, kind]);
  return <div ref={box}>{warn && <div className="flash error" role="alert">{warn}</div>}</div>;
}

/**
 * 팝업 안의 건이 정해지면(새 페이먼트를 저장해 번호가 생김) 창 이름을 그 건의 이름으로 바꾼다. href 는 다른 화면이 그 건을 여는 링크 주소와 같다.
 * 예전엔 처음 연 줄의 이름이 남아, 목록에서 같은 페이먼트를 누르면 창이 하나 더 열려 같은 건을 두 창에서 고쳤다(1차 검토 18).
 */
export function PopIdentity({ kind, href }: { kind: PopKind; href: string }) {
  useEffect(() => {
    if (POP.test(window.name)) window.name = popName(kind, href);
  }, [kind, href]);
  return null;
}

/** 팝업에서만 보이는 닫기 단추 */
export function PopClose() {
  return <button type="button" className="btn pop-only" onClick={() => window.close()}>닫기</button>;
}

/** 이 창이 팝업이고, 이 화면을 원래 창으로 넘길 것인가. 안내(FlashUrl)는 이때 주소에서 떼지 않는다: 먼저 떼면 원래 창에 안내 없이 넘어갔다(5차 검토 2) */
export function handsOver(pathname: string): boolean {
  if (!POP.test(window.name) || POP_PAGE.test(pathname)) return false;
  try {
    return !!window.opener && !window.opener.closed && window.opener.location.origin === location.origin;
  } catch {
    return false;
  }
}

/**
 * 팝업 창이 팝업용이 아닌 화면(삭제 뒤 목록, 안내와 함께 돌아간 줄 화면 등)으로 넘어가면 팝업은 닫는다.
 *  - 안내(msg·error)가 있으면 안내와 팝업에 적던 내용을 원래 창에 넘기고, 원래 창은 있던 화면 그대로 새로 읽는다.
 *    예전엔 원래 창을 그 주소로 옮겨, 안내는 안 보이고 원래 창에 적던 것까지 사라졌다(5차 검토 1·2).
 *  - 안내가 없으면(팝업 안에서 다른 화면으로 가는 링크) 그 주소를 원래 창에서 연다.
 *  - 원래 창이 없거나 받지 못하면 보통 창으로 되돌려 그 화면을 그대로 보인다.
 * 원래 창에서는 팝업이 알리는 것을 듣는다.
 */
export function PopBridge() {
  const pathname = usePathname();
  const router = useRouter();
  const [busy, again] = useTransition();
  const [note, setNote] = useState<{ tone: "msg" | "error"; text: string } | null>(null);
  useEffect(() => {
    const reread = () => again(() => {
      router.refresh();
      window.dispatchEvent(new Event(AWAITING_CHANGED)); // 메뉴의 결재 대기 건수도 함께
    });
    const onClosed = (e: Event) => {
      e.preventDefault();
      reread();
    };
    const onBack = (e: Event) => {
      const b = JSON.parse((e as CustomEvent<string>).detail) as Back;
      setNote(b.error ? { tone: "error", text: b.error } : { tone: "msg", text: b.msg });
      leaveFromPop(b.left);
      onClosed(e);
    };
    const onHide = () => { if (POP.test(window.name)) tellOpener(POP_CLOSED); };
    // 팝업에서 지급예정일을 저장하면 닫기를 기다리지 않고 새로 읽는다: 목록이 옛 날짜를 쥐고 있으면 여러 건 저장이 그 옛 날짜를 본 것으로 보낸다
    return listen([[window, POP_CLOSED, onClosed], [window, POP_BACK, onBack], [window, OWN_DUE, reread], [window, "pagehide", onHide]]);
  }, [router]);
  useEffect(() => { if (!busy) window.dispatchEvent(new Event(OWN_SEEN)); }, [busy]);
  useEffect(() => setNote(null), [pathname]);
  useEffect(() => {
    if (!POP.test(window.name) || POP_PAGE.test(pathname)) return;
    const q = new URLSearchParams(location.search);
    const back: Back = { msg: q.get("msg") ?? "", error: q.get("error") ?? "", left: leftNow() };
    if (handsOver(pathname)) {
      if (!back.msg && !back.error) {
        window.opener.location.href = location.href;
        return window.close();
      }
      if (tellOpener(POP_BACK, JSON.stringify(back))) {
        clearLeft();
        return window.close();
      }
    }
    window.name = "";
    delete document.documentElement.dataset.pop;
  }, [pathname]);
  return note && <Toast tone={note.tone} onClose={() => setNote(null)}>{note.text}</Toast>;
}
