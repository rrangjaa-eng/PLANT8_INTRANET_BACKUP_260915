import { redirect } from "next/navigation";
import { homePath } from "@/lib/device";
export default async function Home() {
  redirect(await homePath());
}
