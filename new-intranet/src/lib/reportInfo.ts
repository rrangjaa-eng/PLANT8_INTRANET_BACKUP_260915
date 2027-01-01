import { projectDateText } from "./dates";
import { rateText } from "./rules";

/**
 * 완료보고서의 머리 정보와 합계 이름. 화면(preview/page)과 인쇄본(ReportPrint), 견적서 인쇄본(QuotePrint)이 이 한 곳에서 받는다.
 * 예전엔 두 곳이 따로 적어 화면에는 클라이언트·수익률이 없고, 같은 칸을 화면은 「규모」·인쇄본은 「대상」이라 불렀다.
 */
export type ReportItem = { label: string; value: string };

export function reportInfo(p: { project_name: string | null; client_kor: string | null; project_date: string | null; project_place: string | null; project_target: string | null }): ReportItem[] {
  return [
    { label: "행사명", value: p.project_name ?? "" },
    { label: "클라이언트", value: p.client_kor ?? "" },
    { label: "행사일", value: projectDateText(p.project_date) },
    { label: "장소", value: p.project_place ?? "" },
    { label: "규모", value: p.project_target ?? "" },
  ];
}

export const REPORT_TOTAL = "총합계 (부가세 별도)";
/** 합계 줄 끝의 수익률. 프로젝트 목록·실행가 화면과 같은 이름과 셈(rules.rateText) */
export const reportRate = (expect: number, execute: number) => `수익률 ${rateText(expect, execute)}`;
