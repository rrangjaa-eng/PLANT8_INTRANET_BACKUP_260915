"use client";
import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import { askAgain, lostRow, tableLocked, watchLeft, watchLock } from "@/lib/rowKeep";
import { notify, rowNotice, watchNotice } from "@/lib/rowNotice";

/**
 * 페이먼트 표에서 보낸 저장(일괄 저장·항목 하나 저장·등록·삭제)의 답을 기다리는 동안 표와 저장·항목 추가·묶기 단추(data-table-lock)를 잠근다.
 * 그사이 더 적은 것은 저장에 들지 않는데 저장이 끝나면 표가 새로 그려져 사라지고, 다른 저장을 또 보내면 무엇이 저장됐는지 가를 수 없다(lib/rowKeep.ts).
 * inert 로 잠근다: 칸을 disabled 로 바꾸면 보내는 값에서 빠지지만 inert 는 값을 그대로 보낸다.
 * 표의 안내(저장 중·항목 저장 결과·새 항목 한도)는 모두 여기 한 자리에 하나씩만 띄운다(lib/rowNotice.ts).
 */
export function TableLock() {
  const on = useSyncExternalStore(watchLock, tableLocked, () => false);
  const lost = useSyncExternalStore(watchLeft, lostRow, () => false);
  const note = useSyncExternalStore(watchNotice, rowNotice, () => null);
  useLayoutEffect(() => {
    if (!on) return;
    const at = document.activeElement;
    const parts = document.querySelectorAll<HTMLElement>("[data-table-lock]");
    parts.forEach((el) => (el.inert = true));
    return () => {
      parts.forEach((el) => (el.inert = false));
      // 잠그면 있던 자리를 잃는다: 그 칸이 아직 있으면 돌려놓는다
      if (document.activeElement === document.body && at instanceof HTMLElement && at.isConnected) at.focus({ preventScroll: true });
    };
  }, [on]);
  useEffect(() => {
    if (!note?.ok) return;
    const t = setTimeout(() => notify(null), note.msg.length > 20 ? 12000 : 2500);
    return () => clearTimeout(t);
  }, [note]);
  useEffect(() => () => notify(null), []);
  if (on && lost)
    return (
      <div className="row-toast flash error" role="alert" data-lost-row>
        연결이 끊겨 저장됐는지 확인하지 못했습니다. 확인될 때까지 표를 고칠 수 없습니다. 적던 내용은 이 창에 보관하고 있습니다. 계속되면 화면을 새로고침해 주세요.{" "}
        <button type="button" className="btn small" onClick={askAgain}>다시 확인</button>
      </div>
    );
  if (on) return <div className="row-toast flash msg table-lock" role="status">저장하고 있습니다. 끝날 때까지 표를 고칠 수 없습니다.</div>;
  if (!note) return null;
  return (
    <div className={`row-toast flash ${note.ok ? "msg" : "error"}`} role={note.ok ? "status" : "alert"}>
      {note.name && <b>{note.name}: </b>}
      {note.msg}
      {!note.ok && <button type="button" className="row-toast-x" onClick={() => notify(null)} aria-label="안내 닫기">×</button>}
    </div>
  );
}
