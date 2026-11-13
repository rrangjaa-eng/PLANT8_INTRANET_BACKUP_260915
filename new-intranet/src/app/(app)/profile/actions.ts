"use server";
import { redirect } from "next/navigation";
import bcrypt from "bcryptjs";
import { requireUser } from "@/lib/session";
import { setPassword, updateProfile } from "@/lib/repo/members";
import { one } from "@/lib/db";
import { str, withMsg } from "@/lib/form";

export async function saveProfile(fd: FormData) {
  const me = await requireUser();
  const name = str(fd, "neo_name", 45);
  const cur = String(fd.get("current") ?? "");
  const next = String(fd.get("next") ?? "");
  const next2 = String(fd.get("next2") ?? "");
  if (!name) redirect(withMsg("/profile", "이름을 입력해 주세요.", "error"));
  if (next || next2) {
    if (next !== next2) redirect(withMsg("/profile", "새 비밀번호 두 칸이 서로 다릅니다.", "error"));
    if (next.length < 8) redirect(withMsg("/profile", "새 비밀번호는 8자 이상으로 해 주세요.", "error"));
    const row = await one<{ pass_hash: string }>("SELECT pass_hash FROM app_member_auth WHERE neo_id = ?", [me.neo_id]);
    if (!row || !(await bcrypt.compare(cur, row.pass_hash))) redirect(withMsg("/profile", "지금 비밀번호가 맞지 않습니다.", "error"));
    await setPassword(me.neo_id, next);
  }
  await updateProfile(me.neo_no, name);
  redirect(withMsg("/profile", "저장했습니다."));
}
