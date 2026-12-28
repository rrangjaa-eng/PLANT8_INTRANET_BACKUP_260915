"use server";
import { reserveBillsOfClient } from "@/lib/repo/reserve";
import { audit } from "@/lib/audit";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { clientByCode, clientByName, clientProjectCount, deleteClient, getClient, insertClient, updateClient } from "@/lib/repo/masters";
import { backTo, FormError, num, str, text, withMsg } from "@/lib/form";
import { firstTime, reply, run, type Reply } from "@/lib/action";
import type { Member } from "@/lib/roles";
import { josa } from "@/lib/josa";

/** 클라이언트 등록·수정의 검사. 「클라이언트 등록」 화면과 프로젝트 화면의 등록 창(registerClient)이 함께 쓴다. id: 고치는 클라이언트(새로 등록하면 0) */
async function checkClient(id: number, name: string, code: string) {
  if (!code || (!id && !name)) throw new FormError("클라이언트명과 코드를 입력해 주세요.");
  const dup = await clientByCode(code);
  if (dup && dup.num !== id) throw new FormError(`코드 「${code}」${josa(String(code), "은는")} 이미 「${dup.partner_name ?? ""}」${josa(String(dup.partner_name ?? ""), "이가")} 쓰고 있습니다. 다른 코드를 적어 주세요.`);
  const sameName = id ? undefined : await clientByName(name);
  if (sameName) throw new FormError(`「${name}」${josa(name, "은는")} 이미 등록된 클라이언트입니다 (코드 ${sameName.partner_id ?? "없음"}). 목록에서 찾아 써 주세요.`);
}

const addClient = (me: Member, name: string, code: string) =>
  insertClient(name, code, (c, id) => audit(me, { kind: "client", action: "추가", num: id, title: name, after: { partner_name: name, partner_id: code } }, c));

/** 프로젝트 등록 화면의 「새로 등록」 창: 화면을 옮기지 않고 등록만 한다(ClientPick) */
export async function registerClient(fd: FormData): Promise<Reply> {
  return reply([...fd.values()], async () => {
    const me = await requireUser();
    const name = text(fd, "partner_name", 45, "클라이언트명");
    const code = text(fd, "partner_id", 45, "코드");
    // 같은 표가 다시 왔으면 첫 전송이 이미 등록했다: 「이미 쓰는 코드」로 막지 않게 검사보다 먼저 본다
    if (!(await firstTime(fd))) return { ok: true, msg: "이미 등록되었습니다." };
    await checkClient(0, name, code);
    await addClient(me, name, code);
    return { ok: true, msg: "등록했습니다." };
  });
}

export async function saveClient(fd: FormData) {
  return run(fd, async () => {
    const back = backTo(fd, "/clients");
    const me = await requireUser();
    const id = num(fd, "num");
    const name = text(fd, "partner_name", 45, "클라이언트명");
    const code = text(fd, "partner_id", 45, "코드");
    await checkClient(id, name, code);
    if (id) {
      const cur = await getClient(id);
      if (!cur) redirect(withMsg(back, "이미 삭제된 클라이언트입니다.", "error"));
      // 변경 기록은 저장과 같은 트랜잭션에서(동시-16)
      const { moved } = await updateClient(id, str(fd, "_ver", 40), code, async (c, r) =>
        audit(me, { kind: "client", action: "수정", num: id, title: cur.partner_name ?? "", before: r.before, after: await getClient(id, c), note: r.moved ? `프로젝트 ${r.moved}건의 클라이언트 코드도 함께 바꿈` : undefined }, c));
      redirect(withMsg(back, moved ? `저장했습니다. 이 클라이언트의 프로젝트 ${moved}건도 새 코드로 바꿨습니다.` : "저장했습니다."));
    }
    if (!(await firstTime(fd))) redirect(withMsg(back, "이미 등록되었습니다."));
    await addClient(me, name, code);
    redirect(withMsg(back, "등록했습니다."));
  }, "/clients");
}

export async function removeClient(fd: FormData) {
  return run(fd, async () => {
    const back = backTo(fd, "/clients");
    const me = await requireUser();
    const c = await getClient(num(fd, "num"));
    if (!c) redirect(withMsg(back, "이미 삭제된 클라이언트입니다."));
    // 쓰는 프로젝트는 지우는 트랜잭션 안에서 클라이언트 행을 잠근 뒤 센다 (masters.deleteUnused)
    const gone = !(await deleteClient(c.num, async (db) => {
      const used = c.partner_id ? await clientProjectCount(c.partner_id, db) : 0;
      if (used) return `「${c.partner_name ?? ""}」${josa(String(c.partner_name ?? ""), "은는")} 프로젝트 ${used}건에 쓰이고 있어 삭제할 수 없습니다. 지우면 그 프로젝트를 고칠 때 클라이언트를 다시 골라야 합니다.`;
      // 리저브 장부는 클라이언트를 번호로 가리키고 전환 때도 비우지 않는다: 지우면 그 클라이언트의 잔액을 볼 곳이 없어진다
      const bills = await reserveBillsOfClient(c.num, db);
      return bills ? `「${c.partner_name ?? ""}」${josa(String(c.partner_name ?? ""), "은는")} 리저브 장부 계산서 ${bills}장에 적혀 있어 삭제할 수 없습니다.` : "";
    }));
    if (gone) redirect(withMsg(back, "이미 삭제된 클라이언트입니다."));
    await audit(me, { kind: "client", action: "삭제", num: c.num, title: c.partner_name ?? "", before: c });
    redirect(withMsg(back, "삭제했습니다."));
  }, "/clients");
}
