import { keepOpenForms } from "./FormKeeper";

/**
 * 폼 전송이 아니라 단추에서 서버 동작을 바로 부르기 직전에 부른다. 지금 화면에 적던 폼을 모두 보관해,
 * 그사이 로그인이 풀려 로그인 화면으로 옮겨 가도 다시 로그인하면 FormKeeper 가 되살린다(예전엔 폼 전송 때만 보관해 적던 내용이 사라졌다).
 * 돌려받은 함수는 서버 답이 돌아오면(성공·거절·끊김) 부른다. 로그인 화면으로 옮겨 가는 중(leaving)이면 부르지 않는다.
 */
export const keepBefore = (): (() => void) => keepOpenForms();

/**
 * 서버 동작이 답 대신 다른 화면(로그인)으로 보냈는가. Next 는 그때 이 표시가 붙은 오류를 던지고 화면은 이미 옮겨 간다.
 * 연결 끊김으로 잘못 보면 보관한 내용을 치워, 다시 로그인해도 적던 것이 돌아오지 않는다.
 */
export const leaving = (e: unknown) => String((e as { digest?: unknown } | null)?.digest ?? "").startsWith("NEXT_REDIRECT");
