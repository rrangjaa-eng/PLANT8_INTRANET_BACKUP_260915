"use server";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { deletePartner, insertPartner, updatePartner } from "@/lib/repo/masters";
import { num, str, withMsg } from "@/lib/form";

export async function savePartner(fd: FormData) {
  await requireUser();
  const id = num(fd, "num");
  const v = {
    company: str(fd, "company", 100),
    contact_name: str(fd, "contact_name", 100),
    contact_phone: str(fd, "contact_phone", 100),
    contact_hphone: str(fd, "contact_hphone", 100),
    account_number: str(fd, "account_number", 100),
  };
  if (!v.company) redirect(withMsg("/partners", "업체명을 입력해 주세요.", "error"));
  if (id) await updatePartner(id, v);
  else await insertPartner(v);
  redirect(withMsg("/partners", "저장했습니다."));
}

export async function removePartner(fd: FormData) {
  await requireUser();
  await deletePartner(num(fd, "num"));
  redirect(withMsg("/partners", "삭제했습니다."));
}
