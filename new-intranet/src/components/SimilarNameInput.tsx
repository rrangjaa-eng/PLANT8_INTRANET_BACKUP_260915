"use client";
import { useEffect, useRef, useState } from "react";
import { FieldName } from "./FieldName";
import { REFILLED } from "./ActionForm";
import { josa } from "@/lib/josa";
import { flatName, readBizNo, SIMILAR_OK, similarMark, similarName, similarView } from "@/lib/partnerRules";

/** 적은 이름(now)과 견줘, 이미 있어 저장되지 않는 곳(taken)이나 다른 곳인지 물을 비슷한 곳(hits)을 고른다 */
export function nameHits<T extends { name: string }>(others: T[], now: string, unique: boolean): { taken?: T; hits: T[] } {
  const taken = unique && now ? others.find((o) => flatName(o.name) === flatName(now)) : undefined;
  return { taken, hits: taken || !now ? [] : others.filter((o) => o.name.trim() !== now && similarName(o.name, now)) };
}

/**
 * 이름 칸. 적는 동안 비슷한 이름으로 이미 등록된 곳을 보여 주고, 다른 곳이 맞는지 표시를 받는다.
 * 표시 칸의 값에 본 곳의 번호와 이름을 담아 보내므로, 그곳 이름이 바뀌었거나 그사이 남이 비슷한 이름을 새로 등록했으면 서버가 다시 묻는다(partnerRules.similarLeft).
 * 이름이 똑같은 곳은 묻지 않는다: 다른 계좌의 등록으로 받거나(업체), 저장이 막으므로 이미 있다고 알린다(unique, 클라이언트).
 */
export function SimilarNameInput({ label, name, defaultValue, prefill, maxLength, what, unique = false, others, bizNo, note, noteApart }: {
  label: string; name: string; defaultValue: string; maxLength: number;
  /** 새로 등록할 때 미리 채울 이름(다른 화면에서 적던 것). 저장된 이름이 아니므로 비슷한 이름은 그대로 견준다 */
  prefill?: string;
  /** 「업체」·「클라이언트」 */
  what: string;
  /** 빈칸만 다른 이름도 같은 곳으로 보아 저장이 막는가(masters.clientByName). 다른 곳이라고 표시해도 저장되지 않으므로 묻지 않는다 */
  unique?: boolean;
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
  const [typed, setTyped] = useState(prefill ?? defaultValue);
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
  const near = now !== defaultValue.trim() ? others.filter((o) => !(o.along && sameBiz)) : [];
  const { taken, hits } = nameHits(near, now, unique);
  const mark = similarMark(hits), seen = similarView(hits, now, what);
  const link = (h: { num: number; name: string; note?: string; href: string }) => (
    <span key={h.num}><a href={h.href} target="_blank" rel="noopener"><b>{h.name}</b></a>{h.note && ` (${h.note})`}</span>
  );
  const tell = sameBiz ? note : noteApart ?? note;
  return (
    <>
      <label className="span2"><FieldName req>{label}</FieldName><input ref={box} name={name} defaultValue={prefill ?? defaultValue} required maxLength={maxLength} /></label>
      {taken && (
        <div className="wide note-box" role="status">
          이미 등록된 {what}입니다: <a href={similarView([taken], now, what).shown[0].href} target="_blank" rel="noopener"><b>{taken.name}</b></a>{taken.note && ` (${taken.note})`}. 새로 등록하지 말고 목록에 있는 {what}{josa(what, "을를")} 사용해 주세요.
        </div>
      )}
      {hits.length > 0 && (
        <div className="wide note-box" role="status">
          {/* 표시는 여기 있는 것 전부를 확인했다는 뜻이므로 이름이 같은 등록도 하나씩 적고, 많으면 나머지는 접어 둔다 */}
          비슷한 이름의 {what}가 이미 {hits.length}곳 있습니다: <span className="similar-list">{seen.shown.map((h, i) => [i > 0 && ", ", link(h)])}</span>
          {seen.rest.length > 0 && <details><summary>나머지 {seen.rest.length}곳 보기</summary><span className="similar-list">{seen.rest.map((h, i) => [i > 0 && ", ", link(h)])}</span></details>}
          <label className="inline">{/* 적은 이름이나 비슷한 곳이 바뀌면 다시 표시하게 새 칸으로 그린다 */}<input key={now + mark} type="checkbox" name={SIMILAR_OK} value={mark} required /> 위와 다른 {what}입니다</label>
        </div>
      )}
      {tell && <small className="muted wide">{tell}</small>}
    </>
  );
}
