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
        {q.error && <div className="flash error">{q.error}</div>}
        <label htmlFor="id">ID</label>
        <input id="id" name="id" autoComplete="username" required autoFocus />
        <label htmlFor="pass">PW</label>
        <input id="pass" name="pass" type="password" autoComplete="current-password" required />
        <button type="submit">로그인 하기</button>
      </form>
    </div>
  );
}
