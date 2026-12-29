import { NextResponse, type NextRequest } from "next/server";

/** 지금 주소를 서버 화면·저장 동작이 알 수 있게 넘긴다 (로그인 뒤 하던 화면으로 돌아가기, 오류 때 원래 화면으로 돌아가기) */
export function middleware(req: NextRequest) {
  const h = new Headers(req.headers);
  h.set("x-p8-path", req.nextUrl.pathname + req.nextUrl.search);
  return NextResponse.next({ request: { headers: h } });
}

// /files: 첨부 파일 올리기는 거치지 않는다. 거치면 본문이 10MB 에서 잘려 큰 파일이 깨진 채 저장된다(주소를 넘겨받을 일도 없다). /files/번호(열기)는 거쳐야 로그인 뒤 그 파일로 돌아온다
export const config = { matcher: ["/((?!_next/|favicon.ico|files/?$).*)"] };
