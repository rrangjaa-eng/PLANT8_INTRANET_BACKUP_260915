import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { idOf, safePath, sp, withMsg } from "@/lib/form";
import { cardUseBlock } from "@/lib/canDo";
import { canSeeCardUse } from "@/lib/rules";
import { snapshot } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import type { Member } from "@/lib/roles";
import { getCardUse } from "@/lib/repo/cards";
import { getProject } from "@/lib/repo/projects";
import { Flash } from "@/components/Flash";
import { CardForm } from "../../CardForm";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "법인카드 사용 수정" };

export default async function EditCardUsePage(props: {
  params: Promise<{ num: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await requireUser();
  const { num } = await props.params;
  const q = sp(await props.searchParams);
  await getSettings(); // 양식이 쓰는 설정은 몇 초 묵은 값을 나눠 쓰므로 먼저 읽어 둔다
  return snapshot(() => editView(me, idOf(num), q)); // 내역·프로젝트·양식이 읽는 것 전부를 한 시점으로(삼-04)
}

async function editView(me: Member, num: number, q: Record<string, string>) {
  const c = await getCardUse(num);
  if (!c) redirect(withMsg("/cards", "사용 내역을 찾을 수 없습니다.", "error"));
  const p = c.event_num ? await getProject(c.event_num) : undefined;
  // 목록에서 안 보이는 내역은 없는 것으로 본다 (열람 규칙 하나: rules.canSeeCardUse)
  if (!canSeeCardUse(me, c, p ?? null)) redirect(withMsg("/cards", "사용 내역을 찾을 수 없습니다.", "error"));
  const why = cardUseBlock(me, c, p ?? null, "수정할");
  if (why) redirect(withMsg("/cards", why, "error"));
  return (
    <div className="m-page">
      <div className="head"><h1>법인카드 사용 수정 <small className="muted">#{c.num}</small></h1></div>
      <Flash q={q} />
      {await CardForm({ me, c, back: safePath(q.back, "/cards") })}
    </div>
  );
}
