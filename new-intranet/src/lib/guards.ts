import "server-only";
import { redirect } from "next/navigation";
import { getProject, type Project } from "./repo/projects";
import { canHandlePayment, canSeePayment, type Payment } from "./repo/payments";
import { canSeeProject, type Member } from "./roles";
import { FormError, withMsg } from "./form";

/** 이미 읽은 프로젝트를 볼 수 있는지 본다(한 시점에 함께 읽은 값을 그대로 쓰는 화면용). 없거나 권한이 없으면 목록으로 돌려보낸다 */
export function projectOk(me: Member, p: Project | undefined): Project {
  if (!p) redirect(withMsg("/projects", "프로젝트를 찾을 수 없습니다.", "error"));
  if (!canSeeProject(me, p)) redirect(withMsg("/projects", "이 프로젝트를 볼 권한이 없습니다.", "error"));
  return p;
}

/** 프로젝트를 읽되, 볼 권한이 없으면 목록으로 돌려보낸다 (옛 시스템은 상세 화면에서 이 검사를 하지 않았다). */
export async function projectFor(me: Member, proNum: number): Promise<Project> {
  return projectOk(me, Number.isFinite(proNum) ? await getProject(proNum) : undefined);
}

/** 볼 수 없는 페이먼트를 열었을 때의 안내 (repo/payments.canSeePayment 의 규칙을 말로) */
export const PAYMENT_HIDDEN = "볼 수 없는 페이먼트입니다. 본인이 올린 것만 볼 수 있고, 팀장은 자기 팀이 맡은 프로젝트의 것과 자기 팀이 결재할 것·결재한 것도 볼 수 있습니다.";

/**
 * 이미 올린 페이먼트의 프로젝트. 본인이 올린 페이먼트는 다른 팀으로 옮겨 그 프로젝트를 볼 수 없게 됐어도 열고 고칠 수 있다
 * (프로젝트 화면 자체는 여전히 열리지 않는다). 볼 수 없는 페이먼트면 까닭을 알린다. 페이먼트를 여는 곳은 모두 이 함수를 지난다.
 */
export async function projectOfPayment(me: Member, pay: Payment, read?: Project): Promise<Project> {
  if (!canSeePayment(me, pay)) throw new FormError(PAYMENT_HIDDEN);
  const p = read ?? (await getProject(pay.pro_num));
  if (p && canHandlePayment(me, pay, p)) return p;
  return projectFor(me, pay.pro_num);
}
