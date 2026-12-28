import { showStamp } from "@/lib/dates";
import { lastEdit, type LastEditOf } from "@/lib/repo/lastEdit";

/** 「마지막으로 고침: 누구 · 언제 · 무엇」 한 줄(불편-37). 기록이 없으면 보이지 않는다. 화면이 열람 권한을 확인한 뒤에만 그린다 */
export async function LastEdit({ of, num }: { of: LastEditOf; num: number }) {
  const e = await lastEdit(of, num);
  return e ? <p className="muted noprint">마지막으로 고침: {e.who} · {showStamp(e.at)} · {e.what}</p> : null;
}
