/**
 * 오래된 휴대폰(iOS 15.3 이하 등)에 없는 브라우저 기능을 쓰는 곳은 여기와 lib/onceToken.ts 뿐이다. 없으면 같은 일을 하는 옛 방법으로 한다.
 * 화면 코드가 이 기능을 바로 부르면 tests/old-browser.test.ts 가 막는다: 없는 기능을 부르면 그 단추가 아무 말 없이 멈춘다.
 */

/** 대화창 열기. 대화창(dialog)을 모르는 브라우저에서는 뒤 화면을 막지 못해도 창은 보인다(globals.css dialog 규칙) */
export function openDialog(d: HTMLDialogElement | null | undefined) {
  if (!d || d.hasAttribute("open")) return;
  if (typeof d.showModal === "function") d.showModal();
  else d.setAttribute("open", "");
}

/** 대화창 닫기. 어느 쪽이든 닫힌 뒤 close 를 알린다(React 의 onClose) */
export function closeDialog(d: HTMLDialogElement | null | undefined) {
  if (!d || !d.hasAttribute("open")) return;
  if (typeof d.close === "function") return d.close();
  d.removeAttribute("open");
  d.dispatchEvent(new Event("close"));
}

/** 단추를 누른 것처럼 양식을 보낸다: 제출을 듣는 곳(submit)도 그대로 불린다. by: 누른 단추(그 단추의 이름·값도 함께 간다) */
export function submitForm(f: HTMLFormElement, by?: HTMLButtonElement) {
  if (typeof f.requestSubmit === "function") return f.requestSubmit(by);
  if (by) return by.click(); // 단추를 누르면 브라우저가 스스로 보낸다
  if (f.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))) f.submit();
}

/** 글자를 복사한다. 돌려주는 값 = 복사했는가 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false; // 브라우저가 막았거나(권한) 없는 기능이다
  }
}
