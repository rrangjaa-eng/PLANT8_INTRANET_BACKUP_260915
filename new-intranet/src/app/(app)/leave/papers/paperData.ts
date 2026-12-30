import type { PaperData } from "@/components/LeavePaper";
import { gotDate, type FullPaper } from "@/lib/repo/leavePromo";

/** 보낸 문서를 종이 부품(LeavePaper)이 받는 모양으로 */
export const paperData = (p: FullPaper): PaperData => ({ ...p, date: p.sent_at!.slice(0, 10), first_date: p.other?.sent_at?.slice(0, 10) ?? null, got: gotDate(p) });
