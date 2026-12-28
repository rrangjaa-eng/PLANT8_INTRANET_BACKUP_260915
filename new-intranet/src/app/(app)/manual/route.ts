/** 가장 새 사용설명서(불편-57): 보는 사람의 자격에 맞는 PDF. 파일은 manuals/ 한 곳이고, 새 판이 나오면 그 파일만 바꾼다(README 「사용설명서」) */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { isAdminTeam, isCeo } from "@/lib/roles";
import { currentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET() {
  const me = await currentUser();
  // 새 탭으로 여는 주소라, 로그인이 풀렸으면 글자 대신 로그인 화면으로 보낸다
  if (!me) return new Response(null, { status: 307, headers: { Location: "/login?next=%2Fmanual", "Cache-Control": "no-store" } });
  const [file, who] = isAdminTeam(me) ? ["admin.pdf", "관리팀용"] : isCeo(me) ? ["ceo.pdf", "대표용"] : ["staff.pdf", "기획팀용"];
  const body = await readFile(path.join(process.cwd(), "manuals", file));
  return new Response(new Uint8Array(body), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(`인트라넷 사용설명서(${who}).pdf`)}`,
      "Cache-Control": "private, no-cache",
    },
  });
}
