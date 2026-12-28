"use client";
import { useEffect, useRef, useState } from "react";
import { registerClient } from "@/app/(app)/clients/actions";
import { REFILLED } from "./ActionForm";
import { AskDialog } from "./AskDialog";
import { useAsk } from "./useAsk";

type Item = { code: string; name: string };

/** 클라이언트 고르기. 목록에 없으면 「새로 등록」으로 이 화면에서 등록하고 바로 고른다(적던 내용은 그대로) */
export function ClientPick({ clients, value, gone }: { clients: Item[]; value: string; gone?: string }) {
  const sel = useRef<HTMLSelectElement>(null);
  const [added, setAdded] = useState<Item[]>([]);
  const [pick, setPick] = useState("");
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const ask = useAsk(registerClient, () => {
    const it = { code: code.trim(), name: name.trim() };
    setAdded((l) => [it, ...l]);
    setPick(it.code);
  });
  // 새 선택지가 그려진 뒤에 고른다
  useEffect(() => {
    if (!pick || !sel.current) return;
    sel.current.value = pick;
    // 사람이 고른 것과 같다: 저장하지 않고 떠나면 묻게 한다
    if (sel.current.form) window.dispatchEvent(new CustomEvent<HTMLFormElement>(REFILLED, { detail: sel.current.form }));
    setPick("");
  }, [pick]);
  const list = [...added.filter((a) => !clients.some((c) => c.code === a.code)), ...clients];
  return (
    <>
      <label>클라이언트 *
        <span className="pick-add">
          <select ref={sel} name="client" defaultValue={value} required aria-label="클라이언트">
            <option value="">선택</option>
            {list.map((c, i) => <option key={`${c.code}-${i}`} value={c.code}>{c.name}</option>)}
          </select>
          <button type="button" className="btn small" onClick={() => { setName(""); setCode(""); ask.show(); }}>새로 등록</button>
        </span>
        {gone !== undefined && <small className="muted">저장된 클라이언트 「{gone}」가 목록에서 지워졌습니다. 다시 골라 주세요.</small>}
      </label>
      {ask.open && (
        <AskDialog title="클라이언트 등록" busy={ask.busy} error={ask.error} onClose={ask.close}
          actions={<button type="button" className="btn primary" disabled={ask.busy || !name.trim() || !code.trim()} onClick={() => ask.send({ partner_name: name, partner_id: code })}>{ask.busy ? "등록 중" : "등록"}</button>}>
          <div className="ask-fields">
            <label>클라이언트명 *<input value={name} onChange={(e) => setName(e.target.value)} maxLength={45} autoFocus /></label>
            <label>코드 *<input value={code} onChange={(e) => setCode(e.target.value)} maxLength={45} /></label>
          </div>
        </AskDialog>
      )}
    </>
  );
}
