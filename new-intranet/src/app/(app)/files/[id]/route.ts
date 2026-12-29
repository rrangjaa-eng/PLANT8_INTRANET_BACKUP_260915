/** 증빙 파일 하나: 열기·내려받기(GET. ?check=1 이면 받을 수 있는지만 답한다), 종류 바꾸기(PATCH ?kind=), 제외(DELETE). 바꾸는 요청은 화면이 보던 곳(?pay= 또는 ?pro=&line=)을 함께 보낸다. 규칙은 lib/repo/paymentFiles */
import { requireUser } from "@/lib/session";
import { FormError, idOf } from "@/lib/form";
import { change, disposition, plain, read, targetOf } from "@/lib/fileHttp";
import { isFileKind } from "@/lib/fileKinds";
import { hasFile, openFile } from "@/lib/fileStore";
import { editableAt, setFileKind, takeOffFile, visibleFile } from "@/lib/repo/paymentFiles";
import { logError } from "@/lib/log";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Ctx) {
  const me = await requireUser();
  const q = new URL(req.url).searchParams, id = idOf((await params).id);
  if (q.get("check"))
    return read(async () => {
      if (!(await hasFile((await visibleFile(me, id)).obj_key))) throw new Error("보관함에 첨부 파일 내용이 없습니다");
      return {};
    });
  try {
    // 권한은 열 때마다 새로 본다. 그 뒤 브라우저가 이미 받은 것이면 내용은 다시 보내지 않는다(내용은 바뀌지 않는다)
    const f = await visibleFile(me, id), etag = `"${f.id}-${f.crc32}"`, keep = { ETag: etag, "Cache-Control": "private, no-cache" };
    if (req.headers.get("if-none-match")?.includes(etag)) return new Response(null, { status: 304, headers: keep });
    const body = await openFile(f.obj_key, req.signal);
    if (!body) throw new Error("보관함에 첨부 파일 내용이 없습니다");
    return new Response(body, {
      headers: {
        "Content-Type": f.mime,
        "Content-Length": String(f.bytes),
        "Content-Disposition": disposition(q.get("dl") ? "attachment" : "inline", f.name),
        "X-Content-Type-Options": "nosniff",
        ...keep,
      },
    });
  } catch (e) {
    if (e instanceof FormError) return plain(e.message, 404);
    logError("files", "첨부 파일을 열지 못함", e);
    return plain("첨부 파일을 열지 못했습니다. 잠시 뒤 다시 열어 주세요.", 500);
  }
}

export async function PATCH(req: Request, { params }: Ctx) {
  return change(req, async (me) => {
    const q = new URL(req.url).searchParams, kind = q.get("kind"), t = targetOf(q);
    if (!isFileKind(kind)) throw new FormError("증빙 종류를 다시 선택해 주세요.");
    return { ok: true, msg: "", files: await setFileKind(me, t, idOf((await params).id), kind, q.get("was") ?? undefined), edit: await editableAt(t) };
  });
}

export async function DELETE(req: Request, { params }: Ctx) {
  return change(req, async (me) => {
    const q = new URL(req.url).searchParams, t = targetOf(q);
    return { ok: true, msg: "", files: await takeOffFile(me, t, idOf((await params).id), q.get("was") ?? undefined), edit: await editableAt(t) };
  });
}
