import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Manual } from "./manuals";

/** 안내 문서 PDF 를 새 탭에 연다. 파일은 manuals/ 한 곳이고, 새 판이 나오면 그 파일만 바꾼다(README 「사용설명서」) */
export async function manualPdf(m: Manual): Promise<Response> {
  const body = await readFile(path.join(process.cwd(), "manuals", m.file));
  return new Response(new Uint8Array(body), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(m.saveAs)}`,
      "Cache-Control": "private, no-cache",
    },
  });
}

/** 새 탭으로 여는 주소라, 로그인이 풀렸으면 글자 대신 로그인 화면으로 보낸다. 로그인하면 보려던 문서가 열린다 */
export const manualAway = (to: string) => new Response(null, { status: 307, headers: { Location: to, "Cache-Control": "no-store" } });
export const manualLogin = (href: string) => manualAway(`/login?next=${encodeURIComponent(href)}`);
