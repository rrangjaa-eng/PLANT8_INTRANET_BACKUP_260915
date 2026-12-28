"use client";
import { useEffect, useRef, useState } from "react";
import { REFILLED } from "./ActionForm";
import { readBizNo, SIMILAR_OK, similarName } from "@/lib/partnerRules";

/**
 * 이름 칸. 적는 동안 비슷한 이름으로 이미 등록된 곳을 보여 주고, 다른 곳이 맞는지 표시를 받는다.
 * 표시 칸의 값에 본 곳의 번호를 담아 보내므로, 그사이 남이 비슷한 이름을 새로 등록했으면 서버가 다시 묻는다(partnerRules.similarLeft).
 * 이름이 똑같은 곳은 여기서 묻지 않는다: 저장이 따로 막거나(클라이언트) 다른 계좌의 등록으로 받는다(업체).
 */
export function SimilarNameInput({ label, name, defaultValue, maxLength, what, others, bizNo, note, noteApart }: {
  label: string; name: string; defaultValue: string; maxLength: number;
  /** 「업체」·「클라이언트」 */
  what: string;
  /** 고치는 것 자신은 뺀 목록 */
  others: { num: number; name: string; note?: string; along?: boolean }[];
  /**
   * 고치는 업체의 지금 사업자등록번호. along(같은 번호의 다른 계좌 등록)은 이름이 함께 바뀌므로 묻지 않지만,
   * 같은 양식의 biz_no 칸에서 번호를 바꾸면 따라 바뀌지 않는 남의 등록이 되어 함께 묻는다 (저장 검사 masters.renamedWith 와 같은 규칙)
   */
  bizNo?: string;
  /** 이름을 바꾸면 무엇이 함께 바뀌는지 안내. noteApart 는 사업자등록번호도 바꿀 때의 안내(다른 계좌 등록이 따라 바뀌지 않는다) */
  note?: string; noteApart?: string;
}) {
  const box = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState(defaultValue);
  const [sameBiz, setSameBiz] = useState(true);
  // 저장이 거절돼 적던 이름이 다시 채워졌을 때도 다시 본다(채우기는 입력 알림을 내지 않는다)
  useEffect(() => {
    const form = box.current?.form;
    const again = () => {
      if (box.current) setTyped(box.current.value);
      const biz = form?.elements.namedItem("biz_no");
      if (biz instanceof HTMLInputElement) setSameBiz(readBizNo(biz.value) === (bizNo ?? ""));
    };
    again();
    window.addEventListener(REFILLED, again);
    form?.addEventListener("input", again);
    return () => {
      window.removeEventListener(REFILLED, again);
      form?.removeEventListener("input", again);
    };
  }, [bizNo]);
  const now = typed.trim();
  const hits = now && now !== defaultValue.trim() ? others.filter((o) => !(o.along && sameBiz) && o.name.trim() !== now && similarName(o.name, now)) : [];
  const ids = [...new Set(hits.map((h) => h.num))].join(",");
  const names = [...new Map(hits.map((h) => [h.name.trim(), h])).values()];
  const tell = sameBiz ? note : noteApart ?? note;
  return (
    <>
      <label className="span2">{label}<input ref={box} name={name} defaultValue={defaultValue} required maxLength={maxLength} /></label>
      {hits.length > 0 && (
        <div className="wide note-box" role="status">
          {/* 표시는 보인 것 전부를 확인했다는 뜻이므로 몇 곳이든 모두 보인다 */}
          비슷한 이름의 {what}가 이미 {names.length}곳 있습니다: <span className="similar-list">{names.map((h, i) => <span key={h.num}>{i > 0 && ", "}<b>{h.name}</b>{h.note && ` (${h.note})`}</span>)}</span>
          <label className="inline"><input key={ids} type="checkbox" name={SIMILAR_OK} value={ids} required /> 위와 다른 {what}입니다</label>
        </div>
      )}
      {tell && <small className="muted wide">{tell}</small>}
    </>
  );
}
