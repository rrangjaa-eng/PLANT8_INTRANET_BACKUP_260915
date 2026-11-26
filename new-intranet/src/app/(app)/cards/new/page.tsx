import { requireUser } from "@/lib/session";
import { idOf, sp } from "@/lib/form";
import { Flash } from "@/components/Flash";
import { CardForm } from "../CardForm";

export default async function NewCardUsePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireUser();
  const q = sp(await searchParams);
  return (
    <div className="m-page">
      <div className="head"><h1>법인카드 사용 등록</h1></div>
      <Flash q={q} />
      <CardForm me={me} eventNum={idOf(q.event_num) || undefined} />
    </div>
  );
}
