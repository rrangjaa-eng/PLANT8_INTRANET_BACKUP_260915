"use client";
import { useEffect, useRef, useState } from "react";
import { registerClient, type ClientItem as Item } from "@/app/(app)/clients/actions";
import { REFILLED } from "./ActionForm";
import { AskDialog } from "./AskDialog";
import { useAsk } from "./useAsk";

/**
 * 클라이언트 고르기. 목록에 없으면 「새로 등록」으로 이 화면에서 등록하고 바로 고른다(적던 내용은 그대로).
 * locked: 고칠 수 없는 화면. 눌러 볼 수 없는 칸은 긴 이름을 끝까지 볼 길이 없으므로 이름을 글로 보인다
 */
export function ClientPick({ clients, value, gone, locked }: { clients: Item[]; value: string; gone?: string; locked?: boolean }) {
  const sel = useRef<HTMLSelectElement>(null);
  const [added, setAdded] = useState<Item[]>([]);
  const [pick, setPick] = useState("");
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [now, setNow] = useState(value);
  const [said, setSaid] = useState("");
  const add = (items: Item[]) => setAdded((l) => [...items.filter((x) => !l.some((a) => a.code === x.code)), ...l]);
  const ask = useAsk("add-client", registerClient, (r) => {
    const it = r.pick ?? { code: code.trim(), name: name.trim() };
    add([it]);
    setPick(it.code);
    setSaid(`「${it.name}」 ${r.msg} 이 프로젝트의 클라이언트로 골라 두었습니다. 프로젝트는 아직 저장 전입니다.`);
  }, (r) => add(r.taken ?? []));
  // 새 선택지가 그려진 뒤에 고른다
  useEffect(() => {
    if (!pick || !sel.current) return;
    sel.current.value = pick;
    setNow(pick);
    sel.current.focus();
    // 사람이 고른 것과 같다: 저장하지 않고 떠나면 묻게 한다
    if (sel.current.form) window.dispatchEvent(new CustomEvent<HTMLFormElement>(REFILLED, { detail: sel.current.form }));
    setPick("");
  }, [pick]);
  // 이미 있던 선택지는 그대로 두고 앞에 더한다: 고른 선택지가 새로 그려지면 고른 것이 풀린다(그래서 이름표(key)를 따로 센다)
  const extra = added.filter((a) => !clients.some((c) => c.code === a.code));
  const list = [...extra, ...clients];
  const full = list.find((c) => c.code === now)?.name ?? "";
  if (locked) return <div className="field-view"><span>클라이언트</span><b>{gone || full || "없음"}</b></div>;
  return (
    <>
      <label>클라이언트 *
        <span className="pick-add">
          <select ref={sel} name="client" defaultValue={value} required aria-label="클라이언트" title={full || undefined} onChange={(e) => { setNow(e.target.value); setSaid(""); }}>
            <option value="">선택</option>
            {extra.map((c) => <option key={`새-${c.code}`} value={c.code}>{c.name}</option>)}
            {clients.map((c, i) => <option key={i} value={c.code}>{c.name}</option>)}
          </select>
          <button type="button" className="btn small" onClick={() => { const was = ask.show(); setName(was?.partner_name ?? ""); setCode(was?.partner_id ?? ""); }}>새로 등록</button>
        </span>
        {said && <small className="muted" role="status">{said}</small>}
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
