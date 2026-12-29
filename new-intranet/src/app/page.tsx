import { redirect } from "next/navigation";
import { homePath } from "@/lib/device";
import { currentUser } from "@/lib/session";
export default async function Home() {
  const me = await currentUser();
  redirect(me ? await homePath(me) : "/login");
}
