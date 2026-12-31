import { isProjectReject, type ProjectAction } from "@/lib/rules";

/**
 * 결재 단추 색을 정하는 한 곳(사용자 결정 12-24 21:03 KST 「버튼은 C안」).
 * 주 단추는 파랑 --act(.btn.primary), 「승인」만 진한 초록(.btn.approve), 반려·승인 취소는 빨간 테두리(.btn.danger).
 * 화면마다 클래스를 따로 적지 말고 이 함수를 쓴다(tests/balance-ui.test.ts 가 검사).
 */
export type BtnTone = "primary" | "approve" | "danger";

/** 프로젝트 결재: 승인요청은 파랑(내 일을 올리는 주 단추), 팀장·관리팀·대표 승인은 초록, 반려·승인 취소는 빨강 */
export function projectTone(a: ProjectAction): BtnTone {
  if (isProjectReject(a)) return "danger";
  if (a === "manager") return "primary";
  return "approve";
}

/** 페이먼트의 승인요청: 내 일을 올리는 주 단추 */
export const PAY_REQUEST_TONE: BtnTone = "primary";

/** 페이먼트 결재의 승인(팀장·관리팀·대표): 반려·삭제는 각자 단추(RejectBox·DelButton)가 그린다 */
export const PAY_APPROVE_TONE: BtnTone = "approve";

/** 연차·휴가 신청의 승인(팀장·대표) */
export const LEAVE_APPROVE_TONE: BtnTone = "approve";
