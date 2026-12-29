import { redirect } from "next/navigation";
import { currentUser } from "@/lib/session";
import { safePath, sp } from "@/lib/form";
import { loginAction } from "./actions";
import { homePath } from "@/lib/device";
import { WidthHint } from "@/components/WidthHint";
import { ActionForm } from "@/components/ActionForm";
import { PasswordInput } from "@/components/PasswordInput";
import { sessionEndText } from "@/lib/sessionEnd";
import { FlashUrl } from "@/components/FlashUrl";

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = sp(await searchParams);
  const next = safePath(q.next, "");
  const me = await currentUser();
  if (me) redirect(next || (await homePath(me)));
  const ended = sessionEndText(q.expired);
  return (
    <div className="login">
      <ActionForm action={loginAction}>
        {/* 회사 이름(균형-18): 예전엔 어느 화면인지 알려 주는 이름이 없었다 */}
        <h1 className="brand">PLANT8 인트라넷</h1>
        {q.error && <><div className="flash error" role="alert">{q.error}</div><FlashUrl /></>}
        {!q.error && ended && (
          <div className="flash msg" role="status">
            {ended}{next ? " 로그인하면 이전 화면으로 돌아갑니다." : ""}
          </div>
        )}
        <input type="hidden" name="next" value={next} />
        <WidthHint />
        <label htmlFor="id">아이디</label>
        <input id="id" name="id" autoComplete="username" required autoFocus maxLength={45} />
        <label htmlFor="pass">비밀번호</label>
        <PasswordInput id="pass" name="pass" />
        <button type="submit">로그인 하기</button>
        <p className="help">비밀번호를 잊었거나 계정이 잠겼으면 관리팀에 문의해 주세요.</p>
      </ActionForm>
    </div>
  );
}
