"use client";
import { useEffect, useRef, type ComponentProps, type RefObject } from "react";
import { useFormStatus } from "react-dom";
import { isEl } from "./formDom";

/** 저장 폼의 전송이 끝났다는 알림(폼을 함께 보낸다) */
export const SENT = "p8:sent";
/** 적던 내용을 되살려 채운 폼이라는 알림(FormKeeper 가 보낸다. 듣는 곳: SimilarNameInput). 채우기는 입력 알림을 내지 않는다 */
export const REFILLED = "p8:refilled";

/**
 * 저장 동작(서버 액션)을 보내는 폼. 모든 저장 폼은 <form action={…}> 대신 이것을 쓴다.
 * 저장 중인지는 React 가 아는 실제 전송 상태(useFormStatus)로 정한다(예전에는 10초 타이머로 짐작했다).
 *   - 누르는 순간: FormKeeper 가 폼에 data-busy 를 달아 두 번째 누름을 막는다(React 가 상태를 바꾸기 전의 빠른 두 번 누름까지).
 *   - 전송이 끝나면(저장 뒤 화면 이동·오류 안내로 돌아옴): 여기서 data-busy 를 뗀다. 10초 넘게 걸리는 저장도 끝날 때까지 막힌다.
 * 보내는 동안은 폼 안을 만지지 못하게 한다(inert): 그때 적은 것은 보낸 자료에 들지 않았는데, 저장이 끝나면 저장된 것으로 정리되어 사라졌다(견적 등록 표).
 * 표 안의 칸처럼 폼 밖에 두고 form 속성으로 이은 칸도 함께 잠근다. disabled 로 잠그면 보낼 자료에서 빠지므로 쓰지 않는다.
 * 전송이 끝나면 「p8:sent」를 알린다: 떠날까요 보호(InputGuard)가 저장이 됐는지 보고 적던 내용 표시를 지울지 정한다.
 * 화면에 아무것도 더 그리지 않는다(폼 안 칸 배치가 그대로다).
 *
 * ver: 고치는 화면의 지문(verOf …). 숨은 칸 _ver 로 보내고, 지문이 바뀌면 폼을 새로 그린다(결정 2026-12-28 동시-12).
 *   다른 사람이 먼저 저장해 「다시 저장」으로 돌아오면 지문이 바뀌므로, 폼 안 칸이 모두 서버의 새 값으로 다시 서고
 *   (손으로 고친 칸·useState 로 값을 들고 있는 칸 모두) 그 위에 FormKeeper 가 내가 고친 칸만 다시 채운다.
 *   지문을 보내는 곳은 여기 하나다(tests/fresh.test.ts 가 name="_ver" 를 직접 쓰는 화면이 없는지 본다).
 */
export function ActionForm({ children, ver, ...props }: Omit<ComponentProps<"form">, "ref"> & { ver?: string }) {
  const ref = useRef<HTMLFormElement>(null);
  return (
    <form ref={ref} key={ver} {...props}>
      <Busy form={ref} />
      {ver !== undefined && <input type="hidden" name="_ver" value={ver} />}
      {children}
    </form>
  );
}

function Busy({ form }: { form: RefObject<HTMLFormElement | null> }) {
  const { pending } = useFormStatus();
  const was = useRef(false), from = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const f = form.current;
    if (!f) return;
    if (pending) {
      f.dataset.busy = "1";
      const at = document.activeElement;
      const fields = Array.from(f.elements);
      from.current = at instanceof HTMLElement && (f.contains(at) || fields.includes(at)) ? at : null;
      f.inert = true; // 보낼 자료는 이미 모았다
      const out = fields.filter((el) => isEl(el) && !f.contains(el) && !el.inert) as HTMLElement[];
      for (const el of out) el.inert = true;
      was.current = true;
      return () => { for (const el of out) el.inert = false; }; // 전송이 끝나거나 폼이 화면에서 빠질 때
    } else if (was.current) {
      delete f.dataset.busy;
      f.inert = false;
      // 잠그느라 빠진 초점을 있던 칸으로 돌려놓는다(다른 곳으로 옮겨 가 있으면 그대로)
      if (from.current?.isConnected && document.activeElement === document.body) from.current.focus({ preventScroll: true });
      window.dispatchEvent(new CustomEvent<HTMLFormElement>(SENT, { detail: f }));
    }
    was.current = pending;
  }, [pending, form]);
  return null;
}
