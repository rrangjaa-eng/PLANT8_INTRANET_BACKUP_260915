import { requireUser } from "@/lib/session";
import { idOf, safePath, sp } from "@/lib/form";
import { Flash } from "@/components/Flash";
import { CardForm } from "../CardForm";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "법인카드 사용 등록" };

export default async function NewCardUsePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireUser();
  const q = sp(await searchParams);
  return (
    <div className="m-page">
      <div className="head"><h1>법인카드 사용 등록</h1></div>
      <Flash q={q} />
      <CardForm me={me} eventNum={idOf(q.event_num) || undefined} back={safePath(q.back, "/cards")} />
    </div>
  );
}
