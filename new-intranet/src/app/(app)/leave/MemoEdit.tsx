import Link from "next/link";
import { ActionForm } from "@/components/ActionForm";
import { CalDialog } from "@/components/CalDialog";
import { verOf } from "@/lib/ver";
import { saveMemo } from "./actions";

/** 내역의 관리팀 메모. 창은 주소로 연다(&memo=lot5, &memo=request12). where: lot(부여·추가·공제) | request(신청) */
type Where = "lot" | "request";
export const memoKey = (where: Where, id: number) => `${where}${id}`;

/** 표의 메모 칸. href 가 없으면(대표) 읽기만 한다 */
export function MemoCell({ memo, href }: { memo: string; href?: string }) {
  if (!href) return <>{memo}</>;
  return <Link className={memo ? undefined : "btn mini"} href={href} scroll={false}>{memo || "메모"}</Link>;
}
/** back: 닫거나 저장한 뒤 보일 주소 */
export function MemoWindow({ where, id, memo, name, back }: { where: Where; id: number; memo: string; name: string; back: string }) {
  return (
    <CalDialog key={memoKey(where, id)} title="메모">
      <ActionForm action={saveMemo} className="cal-form" ver={verOf({ memo }, ["memo"])}>
        <input type="hidden" name="where" value={where} />
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="back" value={back} />
        <div className="ask-fields">
          <label className="w">{name}<textarea name="memo" rows={3} maxLength={300} defaultValue={memo} /></label>
        </div>
        <div className="actions">
          <Link className="btn" data-close href={back} scroll={false}>취소</Link>
          <button className="btn primary">저장</button>
        </div>
      </ActionForm>
    </CalDialog>
  );
}
