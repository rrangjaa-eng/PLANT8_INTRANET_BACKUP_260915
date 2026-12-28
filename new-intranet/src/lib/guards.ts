import "server-only";
import { redirect } from "next/navigation";
import { getProject, type Project } from "./repo/projects";
import { canSeeProject, type Member } from "./roles";
import { withMsg } from "./form";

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
