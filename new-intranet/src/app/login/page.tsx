import { redirect } from "next/navigation";
import { currentUser } from "@/lib/session";
import { safePath, sp } from "@/lib/form";
import { loginAction } from "./actions";
import { homePath } from "@/lib/device";
import { WidthHint } from "@/components/WidthHint";
import { ActionForm } from "@/components/ActionForm";
import { FlashUrl } from "@/components/FlashUrl";

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = sp(await searchParams);
  const next = safePath(q.next, "");
  if (await currentUser()) redirect(next || (await homePath()));
  return (
    <div className="login">
      <ActionForm action={loginAction}>
        {q.error && <><div className="flash error" role="alert">{q.error}</div><FlashUrl /></>}
        {!q.error && q.expired === "1" && (
          <div className="flash msg" role="status">
            로그인한 지 오래되어 다시 로그인이 필요합니다.{next ? " 로그인하면 하던 화면으로 돌아갑니다." : ""}
          </div>
        )}
        <input type="hidden" name="next" value={next} />
        <WidthHint />
        <label htmlFor="id">아이디</label>
        <input id="id" name="id" autoComplete="username" required autoFocus maxLength={45} />
        <label htmlFor="pass">비밀번호</label>
        <input id="pass" name="pass" type="password" autoComplete="current-password" required />
        <button type="submit">로그인 하기</button>
      </ActionForm>
    </div>
  );
}
