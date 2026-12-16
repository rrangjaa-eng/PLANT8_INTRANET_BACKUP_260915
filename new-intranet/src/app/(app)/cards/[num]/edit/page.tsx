import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { idOf, safePath, sp, withMsg } from "@/lib/form";
import { canEditCardUse, projectLocked } from "@/lib/rules";
import { CEO_SUBTEAM, isMgmt } from "@/lib/roles";
import { getCardUse } from "@/lib/repo/cards";
import { getProject } from "@/lib/repo/projects";
import { Flash } from "@/components/Flash";
import { CardForm } from "../../CardForm";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게, U-19) */
export const metadata = { title: "법인카드 사용 수정" };

export default async function EditCardUsePage(props: {
  params: Promise<{ num: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await requireUser();
  const { num } = await props.params;
  const q = sp(await props.searchParams);
  const c = await getCardUse(idOf(num));
  if (!c) redirect(withMsg("/cards", "사용 내역을 찾을 수 없습니다.", "error"));
  const p = c.event_num ? await getProject(c.event_num) : undefined;
  // 사용 팀이 「대표」인 행사 없는 내역은 목록처럼 대표·관리팀에게만 있는 것으로 본다
  if (!p && !isMgmt(me) && (c.neo_subteam ?? "").trim() === CEO_SUBTEAM) redirect(withMsg("/cards", "사용 내역을 찾을 수 없습니다.", "error"));
  if (!canEditCardUse(me, c, p ?? null)) redirect(withMsg("/cards", p && projectLocked(p) && (isMgmt(me) || (c.writeID ?? "").trim() === me.neo_id) ? "관리팀 승인이 끝난 행사의 내역이라 고칠 수 없습니다." : (c.writeID ?? "").trim() === me.neo_id ? "프로젝트를 승인요청한 뒤라 고칠 수 없습니다. 고쳐야 하면 관리팀에 요청해 주세요." : "등록한 사람과 경영관리만 고칠 수 있습니다.", "error"));
  return (
    <div className="m-page">
      <div className="head"><h1>법인카드 사용 수정 <small className="muted">#{c.num}</small></h1></div>
      <Flash q={q} />
      <CardForm me={me} c={c} back={q.back ? safePath(q.back, "/cards") : undefined} />
    </div>
  );
}
