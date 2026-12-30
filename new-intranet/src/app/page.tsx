import { redirect } from "next/navigation";
import { HOME } from "@/lib/home";
import { currentUser } from "@/lib/session";
export default async function Home() {
  const me = await currentUser();
  redirect(me ? HOME : "/login");
}
