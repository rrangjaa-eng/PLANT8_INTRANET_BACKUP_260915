"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { copyProjectAction } from "@/app/(app)/projects/actions";
import { DATE_RANGE, endFrom } from "@/lib/dates";
import { AskDialog } from "./AskDialog";
import { DateInput } from "./DateInput";
import { useAsk } from "./useAsk";
import { useOddAsk } from "./OddAsk";
import { askEventYear, ODD_OK } from "@/lib/oddValues";
import { FieldName } from "./FieldName";

/**
 * 프로젝트 「복사」. year: 서버의 올해(행사일의 해가 이상하면 한 번 묻는다, lib/oddValues). 새 행사일을 먼저 묻는다: 번호의 해는 행사 시작일로 정해지고 한 번 정해지면 바꿀 수 없어,
 * 예전처럼 원본 날짜로 복사하면 올해 행사가 지난해 번호를 받았다.
 */
export function CopyProject({ pro, name, year }: { pro: number; name: string; year: number }) {
  const router = useRouter();
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [note, setNote] = useState("");
  const ask = useAsk(`copy-project:${pro}`, copyProjectAction, (r) => {
    if (r.href) return router.push(r.href);
    setNote(r.msg); // 복사는 됐지만 새 프로젝트의 주소를 아직 모른다
    router.refresh();
  });
  const odd = useOddAsk("그대로 복사");
  return (
    <>
      <button type="button" className="btn mini" onClick={() => { const was = ask.show(); setStart(was?.start_date ?? ""); setEnd(was?.end_date ?? ""); setNote(""); }}>복사</button>
      {note && (
        <span className="row-toast flash msg" role="status">
          {note} 목록에서 새 행사일의 해를 선택해 확인해 주세요.
          <button type="button" className="row-toast-x" onClick={() => setNote("")} aria-label="안내 닫기">×</button>
        </span>
      )}
      {ask.open && (
        <AskDialog title="프로젝트 복사" busy={ask.busy} error={ask.error} onClose={ask.close}
          actions={<button type="button" className="btn primary" disabled={ask.busy || !start} data-wait={ask.busy ? "복사 중" : undefined} onClick={() => odd.ask(askEventYear(start, end, year), (ok) => ask.send({ pro_num: String(pro), start_date: start, end_date: end, [ODD_OK]: ok }))}>복사</button>}>
          <p><b>{name}</b></p>
          <div className="ask-fields">
            <label><FieldName req>새 행사 시작일</FieldName><DateInput value={start} onChange={(e) => setStart(e.target.value)} autoFocus {...DATE_RANGE} /></label>
            <label>새 행사 종료일<DateInput value={end} onChange={(e) => setEnd(e.target.value)} {...endFrom(start)} /></label>
          </div>
          <p className="muted">프로젝트 번호는 새 시작일의 연도로 부여되며, 이후 바꿀 수 없습니다.<br />견적 항목은 금액·실행가·업체명까지 복사합니다. 법인카드 항목과 비고에 사유가 없는 조정 항목은 복사하지 않습니다.<br />승인·계산서·PO 번호·페이먼트도 복사하지 않습니다.</p>
        </AskDialog>
      )}
      {odd.dialog}
    </>
  );
}
