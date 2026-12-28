/** 증빙 파일 하나: 열기·내려받기(GET), 종류 바꾸기(PATCH ?kind=), 제외(DELETE). 규칙은 lib/repo/paymentFiles */
import { requireUser } from "@/lib/session";
import { FormError, idOf } from "@/lib/form";
import { change, disposition, plain } from "@/lib/fileHttp";
import { isFileKind } from "@/lib/fileKinds";
import { openFile } from "@/lib/fileStore";
import { setFileKind, takeOffFile, visibleFile } from "@/lib/repo/paymentFiles";
import { logError } from "@/lib/log";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Ctx) {
  const me = await requireUser();
  try {
    const f = await visibleFile(me, idOf((await params).id));
    const body = await openFile(f.obj_key);
    if (!body) throw new Error("보관함에 첨부 파일 내용이 없습니다");
    return new Response(body, {
      headers: {
        "Content-Type": f.mime,
        "Content-Length": String(f.bytes),
        "Content-Disposition": disposition(new URL(req.url).searchParams.get("dl") ? "attachment" : "inline", f.name),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (e) {
    if (e instanceof FormError) return plain(e.message, 404);
    logError("files", "첨부 파일을 열지 못함", e);
    return plain("첨부 파일을 열지 못했습니다. 잠시 뒤 다시 열어 주세요.", 500);
  }
}

export async function PATCH(req: Request, { params }: Ctx) {
  const me = await requireUser();
  return change(req, async () => {
    const kind = new URL(req.url).searchParams.get("kind");
    if (!isFileKind(kind)) throw new FormError("증빙 종류를 다시 골라 주세요.");
    return { ok: true, msg: "", files: await setFileKind(me, idOf((await params).id), kind) };
  });
}

export async function DELETE(req: Request, { params }: Ctx) {
  const me = await requireUser();
  return change(req, async () => ({ ok: true, msg: "", files: await takeOffFile(me, idOf((await params).id)) }));
}
