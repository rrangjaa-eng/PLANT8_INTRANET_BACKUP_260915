import { redirect } from "next/navigation";
import { currentUser } from "@/lib/session";
import { safePath, sp } from "@/lib/form";
import { loginAction } from "./actions";
import { HOME } from "@/lib/home";
import { ActionForm } from "@/components/ActionForm";
import { FirstFocus } from "@/components/FirstFocus";
import { PasswordInput } from "@/components/PasswordInput";
import { sessionEndText } from "@/lib/sessionEnd";
import { SiteLogo } from "@/components/SiteLogo";
import { logoOf } from "@/lib/siteLogo";
import { getSettings } from "@/lib/settings";
import { DEFAULTS } from "@/lib/settingsRules";
import { FlashUrl } from "@/components/FlashUrl";

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = sp(await searchParams);
  const next = safePath(q.next, "");
  const me = await currentUser();
  if (me) redirect(next || HOME);
  // DB를 읽지 못해도 로그인 화면은 떠야 한다(app/layout.tsx 의 탭 이름과 같다)
  const st = await getSettings().catch(() => DEFAULTS);
  const ended = sessionEndText(q.expired);
  return (
    <div className="login">
      <div className="login-back" aria-hidden="true"><SiteLogo logo={logoOf(st)} /></div>
      <ActionForm action={loginAction}>
        {/* 로고만 둔다(사용자 12-30 22:14 KST). 화면 이름은 로고의 대체 글자와 탭 이름이 알려 준다 */}
        <h1 className="brand"><SiteLogo logo={logoOf(st)} /></h1>
        {q.error && <><div className="flash error" role="alert">{q.error}</div><FlashUrl /></>}
        {!q.error && ended && (
          <div className="flash msg" role="status">
            {ended}{next ? " 로그인하면 이전 화면으로 돌아갑니다." : ""}
          </div>
        )}
        <input type="hidden" name="next" value={next} />
        <label htmlFor="id">아이디</label>
        <input id="id" name="id" autoComplete="username" required autoFocus maxLength={45} />
        <label htmlFor="pass">비밀번호</label>
        <PasswordInput id="pass" name="pass" />
        <FirstFocus touch blank />
        <button type="submit">로그인 하기</button>
        <p className="help">비밀번호를 잊었거나 계정이 잠겼으면 관리팀에 문의해 주세요.</p>
      </ActionForm>
    </div>
  );
}
