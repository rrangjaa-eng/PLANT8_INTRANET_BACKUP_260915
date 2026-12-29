"use client";
/**
 * 로그아웃 단추. 적던 것·올리던 증빙이 있으면 다른 화면으로 갈 때처럼 묻는다. 떠난다고 하면 보낸 올리기 취소가 서버에 닿은 뒤에 로그아웃한다:
 * 로그인이 먼저 끊기면 취소를 받아 주지 않아, 버린 파일이 첨부될 수 있다
 */
import { submitForm } from "@/lib/browser";
import { cancelsDone, cancelsFlying } from "@/lib/cancels";
import { leaveOk, losing } from "./dirtyForms";

let waiting = false;
/** 물어보고, 취소가 닿기를 기다린 뒤 go. 기다리는 사이 새로 적거나 고른 것이 있으면 다시 묻는다(남겠다고 하면 가지 않는다) */
export async function leaveThen(go: () => void) {
  if (waiting) return;
  waiting = true;
  try {
    for (let first = true, asks = losing(); first || asks; first = false, asks = losing()) {
      if (!leaveOk()) return;
      if (cancelsFlying()) await cancelsDone();
    }
    go();
  } finally {
    waiting = false;
  }
}

let passing = false;
/** 로그아웃 단추를 눌렀다 */
export function logoutClick(e: { currentTarget: HTMLButtonElement; preventDefault(): void }) {
  const b = e.currentTarget, f = b.form;
  if (passing || !f) return; // 물어본 뒤 보내는 것: 오래된 브라우저에서는 submitForm 이 이 단추를 다시 누른다
  if (!waiting && !losing() && !cancelsFlying()) return; // 기다릴 것이 없으면 그대로 보낸다
  e.preventDefault();
  void leaveThen(() => {
    passing = true;
    try {
      submitForm(f, b);
    } finally {
      passing = false;
    }
  });
}

export function LogoutButton({ children, ...props }: Omit<React.ComponentProps<"button">, "type" | "onClick">) {
  return (
    <button type="submit" {...props} onClick={logoutClick}>
      {children}
    </button>
  );
}
