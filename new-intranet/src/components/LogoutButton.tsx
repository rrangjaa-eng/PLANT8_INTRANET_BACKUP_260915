"use client";
/**
 * 로그아웃 단추. 적던 것·올리던 증빙이 있으면 다른 화면으로 갈 때처럼 묻는다. 떠난다고 하면 보낸 올리기 취소가 서버에 닿은 뒤에 로그아웃한다:
 * 로그인이 먼저 끊기면 취소를 받아 주지 않아, 버린 파일이 첨부될 수 있다
 */
import { submitForm } from "@/lib/browser";
import { cancelsDone, cancelsFlying } from "@/lib/cancels";
import { leaveOk } from "./dirtyForms";

export function LogoutButton({ children, ...props }: Omit<React.ComponentProps<"button">, "type" | "onClick">) {
  return (
    <button type="submit" {...props}
      onClick={(e) => {
        const b = e.currentTarget, f = b.form;
        if (!leaveOk()) return e.preventDefault();
        if (!f || !cancelsFlying()) return;
        e.preventDefault();
        void cancelsDone().then(() => submitForm(f, b));
      }}
    >
      {children}
    </button>
  );
}
