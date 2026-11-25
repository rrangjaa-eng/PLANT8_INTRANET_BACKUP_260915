"use server";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { clientByCode, clientProjectCount, deleteClient, getClient, insertClient, updateClient } from "@/lib/repo/masters";
import { FormError, num, text, withMsg } from "@/lib/form";
import { firstTime, run } from "@/lib/action";

export async function saveClient(fd: FormData) {
  return run(fd, async () => {
    await requireUser();
    const id = num(fd, "num");
    const name = text(fd, "partner_name", 45, "클라이언트명");
    const code = text(fd, "partner_id", 45, "코드");
    if (!code || (!id && !name)) throw new FormError("클라이언트명과 코드를 입력해 주세요.");
    const dup = await clientByCode(code);
    if (dup && dup.num !== id) throw new FormError(`코드 「${code}」는 이미 「${dup.partner_name ?? ""}」가 쓰고 있습니다. 다른 코드를 적어 주세요.`);
    if (id) {
      if (!(await getClient(id))) redirect(withMsg("/clients", "이미 삭제된 클라이언트입니다.", "error"));
      const moved = await updateClient(id, code);
      redirect(withMsg("/clients", moved ? `저장했습니다. 이 클라이언트의 프로젝트 ${moved}건도 새 코드로 바꿨습니다.` : "저장했습니다."));
    }
    if (!(await firstTime(fd))) redirect(withMsg("/clients", "이미 등록되었습니다."));
    await insertClient(name, code);
    redirect(withMsg("/clients", "등록했습니다."));
  }, "/clients");
}

export async function removeClient(fd: FormData) {
  return run(fd, async () => {
    await requireUser();
    const c = await getClient(num(fd, "num"));
    if (!c) redirect(withMsg("/clients", "이미 삭제된 클라이언트입니다."));
    const used = c.partner_id ? await clientProjectCount(c.partner_id) : 0;
    if (used) throw new FormError(`「${c.partner_name ?? ""}」는 프로젝트 ${used}건에 쓰이고 있어 삭제할 수 없습니다. 지우면 그 프로젝트를 고칠 때 클라이언트를 다시 골라야 합니다.`);
    await deleteClient(c.num);
    redirect(withMsg("/clients", "삭제했습니다."));
  }, "/clients");
}
