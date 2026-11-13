import { redirect } from "next/navigation";
import { currentUser } from "@/lib/session";
import { sp } from "@/lib/form";
import { loginAction } from "./actions";

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (await currentUser()) redirect("/projects");
  const q = sp(await searchParams);
  return (
    <div className="login">
      <form action={loginAction}>
        <h1>PLANT8 인트라넷</h1>
        {q.error && <div className="flash error">{q.error}</div>}
        <label className="inline" htmlFor="id">아이디</label>
        <input id="id" name="id" autoComplete="username" required />
        <label className="inline" htmlFor="pass">비밀번호</label>
        <input id="pass" name="pass" type="password" autoComplete="current-password" required />
        <button className="btn primary" type="submit">로그인</button>
      </form>
    </div>
  );
}
