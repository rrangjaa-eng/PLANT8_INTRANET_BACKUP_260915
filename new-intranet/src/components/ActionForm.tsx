"use client";
import { useEffect, useRef, useState, useSyncExternalStore, type ComponentProps, type RefObject } from "react";
import { flushSync, useFormStatus } from "react-dom";
import { UNSAVED_RECHECK } from "@/lib/unsaved";
import { isStaleVersion } from "@/lib/staleVersion";
import { ROUND_FIELD } from "@/lib/round";
import { isEl, sayAgain, typedEarly } from "./formDom";
import { markDirty } from "./dirtyForms";
import { tellEdited } from "./keepGroup";
import { Toast } from "./Toast";

/** 저장 폼의 전송이 끝났다는 알림(폼을 함께 보낸다) */
export const SENT = "p8:sent";
/** 보낸 저장의 답이 끊겼다는 알림(폼을 함께 보낸다. 듣는 곳: FormKeeper). 폼은 적던 그대로 남아 있다 */
export const CUT = "p8:cut";
/** 적던 내용을 되살려 채운 폼이라는 알림(FormKeeper 가 보낸다. 듣는 곳: SimilarNameInput). 채우기는 입력 알림을 내지 않는다 */
export const REFILLED = "p8:refilled";
/** 프로젝트 폼의 클라이언트가 정해졌다는 알림. 되채우기·「그 값으로」·「새로 등록」은 칸의 입력 알림 없이 값을 바꾸므로 ClientFields 가 칸에 반영된 뒤 알린다 */
export const CLIENT_SET = "p8:client";

/** 저장됐는지는 모른다: 첫 저장이 되고 답만 끊겼을 수 있다. 한 번용 표는 그대로라 다시 눌러도 한 번만 저장된다 */
const LOST = "응답을 받지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요. 이미 저장됐어도 두 번 저장되지 않습니다.";
/** 답을 받지 못한 것인가. 서버가 답한 오류(digest: 화면 이동·서버 오류)와 새 버전이 나온 것은 아니다: 그것은 Next 와 오류 화면이 맡는다 */
const unanswered = (e: unknown) => !(e as { digest?: unknown } | null)?.digest && !isStaleVersion(e);

/** 마지막으로 보낸 저장의 답이 끊긴 폼들 */
const cuts = new WeakSet<HTMLFormElement>();
type Act = ComponentProps<"form">["action"];
/**
 * 저장 동작을 감싼다: 답이 끊기면 오류 화면 대신 적던 화면을 두고 알린다. 폼의 동작도, 단추가 따로 가진 동작(SendButton)도 여기를 지난다.
 * 화면이 켜진 뒤에만 감싼다: 처음부터 감싸면 켜지기 전에 누른 저장이 서버로 바로 가지 못한다. lost: 그 안내
 */
function useSend(action: Act, form: () => HTMLFormElement | null | undefined) {
  const [on, setOn] = useState(false);
  useEffect(() => setOn(true), []);
  const [gone, setGone] = useState(false);
  const send = async (fd: FormData) => {
    const f = form();
    if (f) cuts.delete(f);
    setGone(false);
    try {
      await (action as (fd: FormData) => void | Promise<void>)(fd);
    } catch (e) {
      if (!unanswered(e)) throw e;
      setGone(true);
      if (!f) return;
      cuts.add(f);
      // 저장 동작이 끝나면 React 가 폼을 처음 값으로 되돌린다: 적던 것이 남게 막고, 처음 값을 미리 보이는 날짜 칸(DateInput)에도 알리지 않는다. 그때는 React 가 제 알림(onReset)을 꺼 두어 직접 듣는다
      f.addEventListener("reset", (r) => { if (cuts.has(f)) { r.preventDefault(); r.stopPropagation(); } }, { once: true });
      window.dispatchEvent(new CustomEvent<HTMLFormElement>(CUT, { detail: f }));
    }
  };
  return { send: on && typeof action === "function" ? send : action, lost: gone && <Toast tone="error" onClose={() => setGone(false)}>{LOST}</Toast> };
}

/** 폼의 저장 동작이 아닌 제 동작으로 보내는 단추(결재 폼 안의 「지급예정일 저장」). formAction 을 직접 쓰지 않고 이것을 쓴다(tests/form-wiring.test.ts) */
export function SendButton({ action, ...props }: Omit<ComponentProps<"button">, "ref" | "type" | "formAction"> & { action: (fd: FormData) => void | Promise<void> }) {
  const ref = useRef<HTMLButtonElement>(null);
  const { send, lost } = useSend(action, () => ref.current?.form);
  return <>{lost}<button ref={ref} type="submit" formAction={send} {...props} /></>;
}

/**
 * 저장 동작(서버 액션)을 보내는 폼. 모든 저장 폼은 <form action={…}> 대신 이것을 쓴다.
 * 저장 중인지는 React 가 아는 실제 전송 상태(useFormStatus)로 정한다(예전에는 10초 타이머로 짐작했다).
 *   - 누르는 순간: FormKeeper 가 폼에 data-busy 를 달아 두 번째 누름을 막는다(React 가 상태를 바꾸기 전의 빠른 두 번 누름까지).
 *   - 전송이 끝나면(저장 뒤 화면 이동·오류 안내로 돌아옴): 여기서 data-busy 를 뗀다. 10초 넘게 걸리는 저장도 끝날 때까지 막힌다.
 * 보내는 동안은 폼 안을 만지지 못하게 한다(inert): 그때 적은 것은 보낸 자료에 들지 않았는데, 저장이 끝나면 저장된 것으로 정리되어 사라졌다(견적 등록 표).
 * 표 안의 칸처럼 폼 밖에 두고 form 속성으로 이은 칸과, 그 칸의 값을 바꾸는 단추(「그 값으로」)도 함께 잠근다. disabled 로 잠그면 보낼 자료에서 빠지므로 쓰지 않는다.
 * 전송이 끝나면 「p8:sent」를 알린다: 떠날까요 보호(InputGuard)가 저장이 됐는지 보고 적던 내용 표시를 지울지 정한다.
 * 폼 안에는 아무것도 더 그리지 않는다(폼 안 칸 배치가 그대로다).
 * 답이 끊기면(인터넷·서버 끊김) 적던 화면을 그대로 두고 화면 아래에 알린다(useSend). 예전엔 화면 전체가 오류 화면으로 바뀌었다.
 *
 * ver: 고치는 화면의 지문(verOf …). 숨은 칸 _ver 로 보내고, 지문이 바뀌면 폼을 새로 그린다(결정 2026-12-28 동시-12).
 *   다른 사람이 먼저 저장해 「다시 저장」으로 돌아오면 지문이 바뀌므로, 폼 안 칸이 모두 서버의 새 값으로 다시 서고
 *   (손으로 고친 칸·useState 로 값을 들고 있는 칸 모두) 그 위에 FormKeeper 가 내가 고친 칸만 다시 채운다.
 *   지문을 보내는 곳은 여기 하나다(tests/fresh.test.ts 가 name="_ver" 를 직접 쓰는 화면이 없는지 본다).
 * round: 결재 폼이 본 승인요청 차례(lib/round). 숨은 칸 _round 로 보내고, 차례가 바뀌면 폼을 새로 그린다: 앞 요청에 적던 반려 사유가 다시 올라온 요청에 남지 않게.
 *   되채울 폼을 찾는 이름표에도 들어가(lib/formMatch.FORM_KEYS) 다른 차례의 폼에는 되채우지 않는다. 보내는 곳은 여기 하나다(tests/form-match.test.ts).
 */
export function ActionForm({ children, ver, round, action, ...props }: Omit<ComponentProps<"form">, "ref"> & { ver?: string; round?: number }) {
  const ref = useRef<HTMLFormElement>(null);
  const [turn, setTurn] = useState(0);
  const { send, lost } = useSend(action, () => ref.current);
  return (
    <form ref={ref} key={round === undefined ? ver : `${ver ?? ""}/${round}`} action={send} {...props}>
      <Busy form={ref} turn={turn} look={() => setTurn(turn + 1)} />
      {lost}
      {ver !== undefined && <input type="hidden" name="_ver" value={ver} />}
      {round !== undefined && <input type="hidden" name={ROUND_FIELD} value={round} />}
      {children}
    </form>
  );
}

/**
 * React 는 보내는 동안 폼 안의 부품 하나만 다시 그려져도(값을 쥔 칸이 바뀌거나 칸을 떠날 때) 전송이 끝났다고 잘못 알린다(useFormStatus 의 pending 이 false).
 * 그 말만 믿고 풀면, 겹친 칸이 있는 폼은 누르자마자 풀려 보낸 값과 화면이 달라졌다(두 번 누름도 막지 못했다).
 * 그래서 끝났다는 말을 들으면 폼을 한 번 다시 그려(look) 바른 상태를 읽고, 그때도 끝난 것이면 푼다. turn: 다시 그린 차례
 */
function Busy({ form, turn, look }: { form: RefObject<HTMLFormElement | null>; turn: number; look: () => void }) {
  const { pending } = useFormStatus();
  useTypedEarly(form);
  const from = useRef<HTMLElement | null>(null);
  /** 이 전송 때문에 잠근 폼 밖 칸들. 보내는 중이 아니면 null */
  const out = useRef<HTMLElement[] | null>(null);
  /** 여기까지의 차례에서 들은 「끝났다」는 아직 확인하지 않은 것이다 */
  const known = useRef(0);
  /** 누른 저장 단추: 보내는 동안 이 단추에만 도는 동그라미를 보인다(어느 단추를 눌렀는지는 submit 알림만 안다) */
  const pressed = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const f = form.current;
    if (!f) return;
    const see = (e: SubmitEvent) => { pressed.current = e.submitter; };
    f.addEventListener("submit", see, true);
    return () => f.removeEventListener("submit", see, true);
  }, [form]);
  useEffect(() => {
    const f = form.current;
    if (!f) return;
    if (pending) {
      known.current = turn;
      if (out.current) return;
      f.dataset.busy = "1";
      if (pressed.current) pressed.current.dataset.wait = waitWord(pressed.current.textContent ?? "");
      const at = document.activeElement;
      const fields = Array.from(f.elements);
      from.current = at instanceof HTMLElement && (f.contains(at) || fields.includes(at)) ? at : null;
      f.inert = true; // 보낼 자료는 이미 모았다
      out.current = (fields as HTMLButtonElement[]).filter((el) => (isEl(el) || el.type === "button") && !f.contains(el) && !el.inert);
      for (const el of out.current) el.inert = true;
    } else if (out.current) {
      if (turn <= known.current) return look();
      known.current = turn;
      free(out, pressed);
      delete f.dataset.busy;
      f.inert = false;
      // 잠그느라 빠진 초점을 있던 칸으로 돌려놓는다(다른 곳으로 옮겨 가 있으면 그대로)
      if (from.current?.isConnected && document.activeElement === document.body) from.current.focus({ preventScroll: true });
      const typed = f.dataset.dirty !== undefined;
      window.dispatchEvent(new CustomEvent<HTMLFormElement>(SENT, { detail: f }));
      // 답이 끊긴 폼은 저장된 것이 아니다: 「저장 전」 표시를 되돌려 「떠날까요?」를 계속 묻는다
      if (typed && cuts.has(f)) markDirty(f);
    }
  }, [pending, turn, form]);
  // 보내는 중에 폼이 화면에서 빠질 때(지문이 바뀌어 새로 그려짐): 위의 알림이 나가지 못하므로 떠난 폼의 「저장 전」 표시를 다시 세게 해 인쇄가 막히지 않게 한다
  useEffect(() => () => {
    free(out, pressed);
    window.dispatchEvent(new Event(UNSAVED_RECHECK));
  }, []);
  return null;
}
const never = () => () => undefined;
/** 화면이 켜지기 전에 이 폼에 적은 것(formDom.EARLY_SCRIPT)을 켜진 뒤 다시 알린다. 저장 폼은 모두 ActionForm 이라 여기 한 곳이다 */
function useTypedEarly(form: RefObject<HTMLFormElement | null>) {
  // 서버가 그린 화면을 이어받을 때만 React 가 셋째 함수를 부른다. 답은 늘 같아 한 번 더 그리지 않는다
  const served = useRef(false);
  useSyncExternalStore(never, () => false, () => { served.current = true; return false; });
  // useLayoutEffect 로 앞당기지 않는다: 안쪽 부품의 것은 바깥 <form> 의 ref 가 채워지기 전에 돌아 늘 비어 있었다(tests/form-wiring.test.ts)
  useEffect(() => {
    if (!served.current) return;
    served.current = false;
    const typed = typedEarly(form.current);
    // 그리는 도중에는 한 칸씩 반영할 수 없다. 한 칸씩 반영해야 다음 칸이 앞 칸의 값을 덮지 않는다
    if (typed.length) queueMicrotask(() => {
      for (const x of typed) flushSync(() => sayAgain(x));
      // 다시 낸 알림은 사람이 낸 것이 아니라, 저장하지 않은 내용이 있음을 따로 적고 알린다(FormKeeper 는 이 폼보다 늦게 켜질 수 있어 켜질 때 이 표시를 본다)
      if (form.current) markDirty(form.current);
      tellEdited(form.current);
    });
  }, [form]);
}
/** 누른 단추에는 도는 동그라미가 보이고(CSS [data-wait]), 화면 읽기 프로그램은 이 말을 읽는다: 적은 것을 남기는 단추는 「저장 중」, 승인·삭제 같은 나머지는 「처리 중」 */
export const waitWord = (label: string) => (/저장|수정|등록|추가/.test(label) ? "저장 중" : "처리 중");
/** 폼 밖의 단추·칸은 폼이 새로 서도 그대로 남으므로, 잠금과 도는 동그라미를 늘 함께 푼다 */
const free = (out: { current: HTMLElement[] | null }, pressed: { current: HTMLElement | null }) => {
  delete pressed.current?.dataset.wait;
  for (const el of out.current ?? []) el.inert = false;
  out.current = null;
};
