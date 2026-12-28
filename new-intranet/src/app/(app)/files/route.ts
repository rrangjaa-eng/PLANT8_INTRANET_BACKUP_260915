/** 페이먼트 증빙: 목록(GET. ?pay= 이면 지급 내용도), 올리기(POST, 본문이 파일 하나, 이름·올리기 번호는 머리글). 규칙은 lib/repo/paymentFiles */
import { requireUser } from "@/lib/session";
import { FormError } from "@/lib/form";
import { bodyWithin, change, nameOf, read, targetOf } from "@/lib/fileHttp";
import { FILE_TOKEN, guessKind, isFileKind } from "@/lib/fileKinds";
import { addFile, checkTarget, filesAt } from "@/lib/repo/paymentFiles";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const me = await requireUser();
  return read(() => filesAt(me, targetOf(new URL(req.url).searchParams)));
}

export async function POST(req: Request) {
  const me = await requireUser();
  return change(req, async () => {
    const q = new URL(req.url).searchParams;
    const t = targetOf(q);
    // 큰 본문을 받기 전에 권한부터 본다
    await checkTarget(me, t);
    const name = nameOf(req), token = req.headers.get(FILE_TOKEN) ?? "";
    if (!/^[0-9a-f-]{36}$/.test(token)) throw new FormError("화면을 새로 불러온 뒤 다시 첨부해 주세요.");
    const kind = q.get("kind") || guessKind(name);
    if (!isFileKind(kind)) throw new FormError("증빙 종류를 다시 골라 주세요.");
    return { ok: true, msg: "", files: await addFile(me, t, { name, kind, data: await bodyWithin(req), token }) };
  });
}
