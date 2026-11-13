"use server";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { projectFor } from "@/lib/guards";
import { num, str, all, withMsg } from "@/lib/form";
import { isMgmt, TEAMS, ALL_SUBTEAMS } from "@/lib/roles";
import { canDeleteProject, projectActions, type ProjectAction } from "@/lib/rules";
import { leaderIdForSubteam } from "@/lib/repo/members";
import {
  childCounts, deleteProject, insertProject, resetProjectFlags, setProjectFlag, updateInvoices, updateProject, type ProjectInput,
} from "@/lib/repo/projects";
import { one } from "@/lib/db";
import { splitCode, validCode } from "@/lib/projectCode";

function readProject(fd: FormData): ProjectInput {
  return {
    client: str(fd, "client", 45),
    client_kor: "",
    client_name: str(fd, "client_name", 45),
    team: str(fd, "team", 45),
    subteam: str(fd, "subteam", 45),
    project_quotation: num(fd, "quotation"),
    start_date: str(fd, "start_date", 20),
    end_date: str(fd, "end_date", 20),
    project_place: str(fd, "place", 500),
    project_target: str(fd, "targetsize", 500),
    project_name: str(fd, "projectname", 500),
    po_gbn: str(fd, "po_gbn", 1) === "Y" ? "Y" : "N",
    po_number: str(fd, "po_number", 45),
    description: str(fd, "description", 5000),
    common_project: str(fd, "common_project") === "common" ? "common" : "team",
    code: str(fd, "code", 10).replace(/\D/g, ""),
  };
}

export async function saveProject(fd: FormData) {
  const me = await requireUser();
  const proNum = num(fd, "pro_num");
  const v = readProject(fd);
  const back = proNum ? `/projects/${proNum}/edit` : "/projects/new";
  if (!v.client || !v.team || !v.subteam) redirect(withMsg(back, "클라이언트·국·팀은 꼭 입력해야 합니다.", "error"));
  if (!(TEAMS as readonly string[]).includes(v.team) || !(ALL_SUBTEAMS as readonly string[]).includes(v.subteam))
    redirect(withMsg(back, "국·팀 값이 올바르지 않습니다.", "error"));
  if (!/^\d{4}[./-]\d{1,2}[./-]\d{1,2}$/.test(v.start_date)) redirect(withMsg(back, "행사 시작일을 2026.04.06 형식으로 입력해 주세요.", "error"));
  if (v.end_date && !/^\d{4}[./-]\d{1,2}[./-]\d{1,2}$/.test(v.end_date)) redirect(withMsg(back, "행사 종료일 형식이 올바르지 않습니다.", "error"));
  const client = await one<{ partner_name: string }>("SELECT partner_name FROM fone_client WHERE partner_id = ? LIMIT 1", [v.client]);
  if (!client) redirect(withMsg(back, "등록된 클라이언트를 골라 주세요.", "error"));
  v.client_kor = client.partner_name;
  // 행사명 칸에 [26001]을 같이 적었으면 번호와 이름을 나눠 받는다
  const typed = splitCode(v.project_name);
  if (typed.code && !v.code) v.code = typed.code;
  v.project_name = typed.rest;
  if (v.code && !validCode(v.code)) redirect(withMsg(back, "프로젝트 번호는 26001처럼 숫자 5자리로 적어 주세요. 비우면 자동으로 매깁니다.", "error"));

  let id = proNum;
  if (proNum) {
    await projectFor(me, proNum);
    await updateProject(proNum, v);
  } else {
    id = (await insertProject(v, me.neo_id)).id;
  }
  if (isMgmt(me) && fd.has("invoice_money")) {
    const money = all(fd, "invoice_money");
    const dates = all(fd, "invoice_date");
    await updateInvoices(id, money.map((m, i) => ({ money: m, date: dates[i] ?? "" })));
  }
  redirect(withMsg("/projects", proNum ? "프로젝트를 수정했습니다." : "프로젝트를 등록했습니다."));
}

const STEP: Record<Exclude<ProjectAction, "ceoCancel">, "manager" | "leader" | "admin" | "ceo"> = {
  manager: "manager",
  leader: "leader",
  admin: "admin",
  ceo: "ceo",
};

export async function projectApprove(fd: FormData) {
  const me = await requireUser();
  const proNum = num(fd, "pro_num");
  const action = str(fd, "action") as ProjectAction;
  const back = str(fd, "back", 1000) || "/projects";
  const p = await projectFor(me, proNum);
  const leader = await leaderIdForSubteam(me.neo_subteam);
  if (!projectActions(me, p, leader).includes(action)) redirect(withMsg(back, "지금 이 승인을 할 수 없습니다.", "error"));
  if (action === "ceoCancel") await resetProjectFlags(proNum, me);
  else await setProjectFlag(proNum, STEP[action], me);
  redirect(withMsg(back, action === "ceoCancel" ? "승인을 취소했습니다." : "승인했습니다."));
}

export async function removeProject(fd: FormData) {
  const me = await requireUser();
  const proNum = num(fd, "pro_num");
  const back = str(fd, "back", 1000) || "/projects";
  const p = await projectFor(me, proNum);
  if (!canDeleteProject(me, p)) redirect(withMsg(back, "삭제할 권한이 없습니다.", "error"));
  const c = await childCounts(proNum);
  if (c.lines || c.payments || c.cards)
    redirect(withMsg(back, `견적 줄 ${c.lines}건, 지급요청 ${c.payments}건, 법카 ${c.cards}건이 남아 있어 삭제할 수 없습니다. 먼저 정리해 주세요.`, "error"));
  await deleteProject(proNum);
  redirect(withMsg(back, "삭제했습니다."));
}
