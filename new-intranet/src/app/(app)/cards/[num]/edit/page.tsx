import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { sp, withMsg } from "@/lib/form";
import { canEditCardUse } from "@/lib/rules";
import { getCardUse } from "@/lib/repo/cards";
import { getProject } from "@/lib/repo/projects";
import { Flash } from "@/components/Flash";
import { CardForm } from "../../CardForm";

export default async function EditCardUsePage(props: {
  params: Promise<{ num: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await requireUser();
  const { num } = await props.params;
  const q = sp(await props.searchParams);
  const c = await getCardUse(Number(num));
  if (!c) redirect(withMsg("/cards", "사용 내역을 찾을 수 없습니다.", "error"));
  const p = c.event_num ? await getProject(c.event_num) : undefined;
  if (!canEditCardUse(me, c, p ?? null)) redirect(withMsg("/cards", "고칠 권한이 없거나 승인이 끝난 행사입니다.", "error"));
  return (
    <>
      <div className="head"><h1>법인카드 사용 수정 <small className="muted">#{c.num}</small></h1></div>
      <Flash q={q} />
      <CardForm me={me} c={c} />
    </>
  );
}
