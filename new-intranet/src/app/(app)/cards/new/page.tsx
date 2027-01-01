import { requireUser } from "@/lib/session";
import { snapshot } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { idOf, safePath, sp } from "@/lib/form";
import { Flash } from "@/components/Flash";
import { getCardUse } from "@/lib/repo/cards";
import { sameId } from "@/lib/roles";
import { CardForm } from "../CardForm";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "법인카드 사용 등록" };

export default async function NewCardUsePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireUser();
  const q = sp(await searchParams);
  await getSettings(); // 양식이 쓰는 설정은 몇 초 묵은 값을 나눠 쓰므로 먼저 읽어 둔다
  // 고른 프로젝트가 잠겼는지와 고르는 목록을 한 시점으로 읽는다(삼-04): 그사이 승인이 바뀌면 안내 없이 고른 것만 풀린다
  const form = await snapshot(async () => {
    const from = idOf(q.from) ? await getCardUse(idOf(q.from)) : undefined; // 「등록하고 이어서」: 내가 등록한 내역만
    return CardForm({ me, eventNum: idOf(q.event_num) || undefined, like: from && sameId(from.writeID, me.neo_id) ? from : undefined, back: safePath(q.back, "/cards") });
  });
  return (
    <div className="m-page">
      <div className="head"><h1>법인카드 사용 등록</h1></div>
      <Flash q={q} />
      {form}
    </div>
  );
}
