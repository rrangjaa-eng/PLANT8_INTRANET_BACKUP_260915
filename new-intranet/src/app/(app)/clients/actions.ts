"use server";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { deleteClient, insertClient, updateClient } from "@/lib/repo/masters";
import { num, str, withMsg } from "@/lib/form";

export async function saveClient(fd: FormData) {
  await requireUser();
  const id = num(fd, "num");
  const name = str(fd, "partner_name", 45);
  const code = str(fd, "partner_id", 45);
  if (!code || (!id && !name)) redirect(withMsg("/clients", "클라이언트명과 코드를 입력해 주세요.", "error"));
  if (id) await updateClient(id, code);
  else await insertClient(name, code);
  redirect(withMsg("/clients", "저장했습니다."));
}

export async function removeClient(fd: FormData) {
  await requireUser();
  await deleteClient(num(fd, "num"));
  redirect(withMsg("/clients", "삭제했습니다."));
}
