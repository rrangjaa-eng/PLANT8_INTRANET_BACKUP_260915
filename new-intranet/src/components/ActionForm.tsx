"use client";
import { useEffect, useRef, type ComponentProps, type RefObject } from "react";
import { useFormStatus } from "react-dom";
import { sentGone } from "@/lib/rowKeep";

/** 저장 폼의 전송이 끝났다는 알림(폼을 함께 보낸다) */
export const SENT = "p8:sent";
/** 적던 내용을 되살려 채운 폼이라는 알림(FormKeeper 가 보낸다): 아직 저장되지 않은 내용이다 */
export const REFILLED = "p8:refilled";
/** 표(페이먼트)의 줄에 적던 것이 생기거나 없어졌다는 알림(폼의 id 를 보낸다): InputGuard 가 저장하지 않은 줄을 다시 센다 */
export const ROWS = "p8:rows";

/**
 * 저장 동작(서버 액션)을 보내는 폼. 모든 저장 폼은 <form action={…}> 대신 이것을 쓴다.
 * 저장 중인지는 React 가 아는 실제 전송 상태(useFormStatus)로 정한다(예전에는 10초 타이머로 짐작했다).
 *   - 누르는 순간: FormKeeper 가 폼에 data-busy 를 달아 두 번째 누름을 막는다(React 가 상태를 바꾸기 전의 빠른 두 번 누름까지).
 *   - 전송이 끝나면(저장 뒤 화면 이동·오류 안내로 돌아옴): 여기서 data-busy 를 뗀다. 10초 넘게 걸리는 저장도 끝날 때까지 막힌다.
 * 전송이 끝나면 「p8:sent」를 알린다: 떠날까요 보호(InputGuard)가 저장이 됐는지 보고 적던 내용 표시를 지울지 정한다.
 * 화면에 아무것도 더 그리지 않는다(폼 안 칸 배치가 그대로다).
 */
export function ActionForm({ children, ...props }: Omit<ComponentProps<"form">, "ref">) {
  const ref = useRef<HTMLFormElement>(null);
  return (
    <form ref={ref} {...props}>
      <Busy form={ref} />
      {children}
    </form>
  );
}

function Busy({ form }: { form: RefObject<HTMLFormElement | null> }) {
  const { pending } = useFormStatus();
  const was = useRef(false);
  useEffect(() => {
    const f = form.current;
    if (!f) return;
    if (pending) f.dataset.busy = "1";
    else if (was.current) {
      delete f.dataset.busy;
      window.dispatchEvent(new CustomEvent<HTMLFormElement>(SENT, { detail: f }));
    }
    was.current = pending;
  }, [pending, form]);
  // 답을 기다리던 폼이 화면에서 사라지면 위 알림이 오지 않는다: 페이먼트 표의 잠금이 남지 않게 알린다
  useEffect(() => () => void (was.current && sentGone()), []);
  return null;
}
