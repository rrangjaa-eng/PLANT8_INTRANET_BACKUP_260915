/** 페이먼트 증빙: 목록과 지급 내용(GET ?pay=), 올리기(POST, 본문이 파일 하나). 규칙은 lib/repo/paymentFiles */
import { requireUser } from "@/lib/session";
import { FormError, idOf } from "@/lib/form";
import { bodyWithin, change, read, targetOf } from "@/lib/fileHttp";
import { guessKind, isFileKind } from "@/lib/fileKinds";
import { addFile, checkTarget, viewPayment } from "@/lib/repo/paymentFiles";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const me = await requireUser();
  return read(() => viewPayment(me, idOf(new URL(req.url).searchParams.get("pay"))));
}

export async function POST(req: Request) {
  const me = await requireUser();
  return change(req, async () => {
    const q = new URL(req.url).searchParams;
    const t = targetOf(q);
    // 큰 본문을 받기 전에 권한부터 본다
    await checkTarget(me, t);
    const name = q.get("name") ?? "";
    const kind = q.get("kind") || guessKind(name);
    if (!isFileKind(kind)) throw new FormError("증빙 종류를 다시 골라 주세요.");
    return { ok: true, msg: "", files: await addFile(me, t, { name, kind, data: await bodyWithin(req) }) };
  });
}
