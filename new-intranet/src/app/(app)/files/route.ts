/** 페이먼트 증빙: 목록(GET. ?pay= 이면 지급 내용도), 올리기(POST, 본문이 파일 하나, 이름·올리기 번호는 머리글. ?late=1 은 승인 뒤라 뺄 수 없음을 안다는 뜻), 올리기 취소(DELETE, 올리기 번호로). 규칙은 lib/repo/paymentFiles */
import { requireUser } from "@/lib/session";
import { FormError } from "@/lib/form";
import { change, nameOf, partyFrom, read, targetOf, withBody } from "@/lib/fileHttp";
import { FILE_TOKEN, type FilesReply, guessKind, isFileKind } from "@/lib/fileKinds";
import { addFile, cancelUpload, checkTarget, ClosedAsk, editableAt, filesAt, LateAsk, listOf, SameFile } from "@/lib/repo/paymentFiles";

export const dynamic = "force-dynamic";

const tokenOf = (req: Request) => {
  const token = req.headers.get(FILE_TOKEN) ?? "";
  if (!/^[0-9a-f-]{36}$/.test(token)) throw new FormError("화면을 새로 불러온 뒤 다시 첨부해 주세요.");
  return token;
};

export async function GET(req: Request) {
  const me = await requireUser();
  return read(() => filesAt(me, targetOf(new URL(req.url).searchParams)));
}

export async function POST(req: Request) {
  return change(req, async (me): Promise<FilesReply & { msg: string }> => {
    const q = new URL(req.url).searchParams;
    const t = targetOf(q), party = partyFrom(q);
    // 큰 본문을 받기 전에 권한부터 본다
    await checkTarget(me, t, party);
    const name = nameOf(req), token = tokenOf(req);
    const kind = q.get("kind") || guessKind(name);
    if (!isFileKind(kind)) throw new FormError("증빙 종류를 다시 선택해 주세요.");
    try {
      return { ok: true, msg: "", files: await withBody(req, (data) => addFile(me, t, { name, kind, data, token, lateOk: q.get("late") === "1", party, signal: req.signal })), edit: await editableAt(t) };
    } catch (e) {
      if (e instanceof ClosedAsk) return { ok: false, msg: e.message, closed: true };
      // 이미 있으니 된 것이다. 화면이 안내만 한다
      if (e instanceof SameFile) return { ok: true, msg: e.message, files: await listOf(me, t), edit: await editableAt(t) };
      if (e instanceof LateAsk) return { ok: false, msg: e.message, late: true };
      throw e;
    }
  });
}

export async function DELETE(req: Request) {
  // 목록은 함께 돌려주지 않는다: 그사이 페이먼트가 삭제되어 목록을 읽지 못해도 취소는 된 것이다
  return change(req, async (me) => ({ ok: true, msg: "", attached: await cancelUpload(me, tokenOf(req)) }));
}
