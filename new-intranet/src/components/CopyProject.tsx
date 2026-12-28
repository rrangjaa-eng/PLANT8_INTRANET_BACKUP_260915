"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { copyProjectAction } from "@/app/(app)/projects/actions";
import { DATE_RANGE } from "@/lib/dates";
import { AskDialog } from "./AskDialog";
import { DateInput } from "./DateInput";
import { useAsk } from "./useAsk";

/**
 * 프로젝트 「복사」. 새 행사일을 먼저 묻는다: 번호의 해는 행사 시작일로 정해지고 한 번 정해지면 바꿀 수 없어,
 * 예전처럼 원본 날짜로 복사하면 올해 행사가 지난해 번호를 받았다.
 */
export function CopyProject({ pro, name }: { pro: number; name: string }) {
  const router = useRouter();
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const ask = useAsk(copyProjectAction, (r) => (r.href ? router.push(r.href) : router.refresh()));
  return (
    <>
      <button type="button" className="btn mini" onClick={() => { setStart(""); setEnd(""); ask.show(); }}>복사</button>
      {ask.open && (
        <AskDialog title="프로젝트 복사" busy={ask.busy} error={ask.error} onClose={ask.close}
          actions={<button type="button" className="btn primary" disabled={ask.busy || !start} onClick={() => ask.send({ pro_num: String(pro), start_date: start, end_date: end })}>{ask.busy ? "복사 중" : "복사"}</button>}>
          <p><b>{name}</b></p>
          <div className="ask-fields">
            <label>새 행사 시작일 *<DateInput value={start} onChange={(e) => setStart(e.target.value)} autoFocus {...DATE_RANGE} /></label>
            <label>새 행사 종료일<DateInput value={end} onChange={(e) => setEnd(e.target.value)} {...DATE_RANGE} /></label>
          </div>
          <p className="muted">프로젝트 번호는 새 시작일의 해로 매기고, 나중에 바꿀 수 없습니다.<br />견적 항목은 금액·실행가·업체명까지 복사합니다. 승인·계산서·PO 번호·페이먼트·법인카드는 복사하지 않습니다.</p>
        </AskDialog>
      )}
    </>
  );
}
