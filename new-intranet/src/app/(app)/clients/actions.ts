"use server";
import { reserveBillsOfClient } from "@/lib/repo/reserve";
import { audit } from "@/lib/audit";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { clientByCode, clientProjectCount, deleteClient, getClient, insertClient, listClients, updateClient } from "@/lib/repo/masters";
import { backTo, FormError, num, str, text, withMsg } from "@/lib/form";
import { firstTime, reply, run, type Reply } from "@/lib/action";
import type { Member } from "@/lib/roles";
import { josa } from "@/lib/josa";
import { tightOf } from "@/lib/sort";

/** 빈칸 검사. 이미 쓰는 이름·코드인지는 저장과 같은 트랜잭션에서 본다(masters.checkClientTaken) */
function needClient(id: number, name: string, code: string) {
  if (!code || (!id && !name)) throw new FormError("클라이언트명과 코드를 입력해 주세요.");
}

const addClient = (me: Member, name: string, code: string) =>
  insertClient(name, code, (c, id) => audit(me, { kind: "client", action: "추가", num: id, title: name, after: { partner_name: name, partner_id: code } }, c));

export type ClientReply = Reply & {
  /** 고를 클라이언트: 방금 등록한 것, 또는 이름·코드가 모두 같아 이미 있던 것 */ pick?: ClientItem;
  /** 이름이나 코드가 겹쳐 거절됐을 때 그 클라이언트들. 연 뒤에 등록된 것이면 화면 목록에 없으므로 더해 준다(고르지는 않는다) */ taken?: ClientItem[];
};
export type ClientItem = { code: string; name: string };

/** 프로젝트 등록 화면의 「새로 등록」 창: 화면을 옮기지 않고 등록만 한다(ProjectPairs) */
export async function registerClient(fd: FormData): Promise<ClientReply> {
  let name = "", code = "";
  const r = await reply([...fd.values()], async () => {
    const me = await requireUser();
    const first = await firstTime(fd);
    name = text(fd, "partner_name", 45, "클라이언트명");
    code = text(fd, "partner_id", 45, "코드");
    if (!first) return { ok: true, msg: "이미 등록되었습니다." };
    needClient(0, name, code);
    await addClient(me, name, code);
    return { ok: true, msg: "등록했습니다." };
  });
  if (!name || !code) return r;
  if (r.ok) return { ...r, pick: { code, name } };
  // 다른 사람이 막 등록했거나, 앞서 등록되고 답만 끊긴 것일 수 있다
  const taken = await clientsLike(name, code).catch(() => []);
  const pick = taken.find((c) => c.name === name && c.code === code);
  return pick ? { ok: true, msg: "이미 등록된 클라이언트입니다.", settled: true, pick } : { ...r, taken };
}
/** 이름이나 코드가 같은 클라이언트(겹침 검사와 같은 기준). 프로젝트의 클라이언트는 코드로 고르므로 코드가 있는 것만 */
async function clientsLike(name: string, code: string): Promise<ClientItem[]> {
  const byCode = await clientByCode(code);
  const byName = (await listClients()).filter((c) => tightOf(c.partner_name ?? "") === tightOf(name));
  return [...(byCode ? [byCode] : []), ...byName.filter((c) => c.num !== byCode?.num)]
    .flatMap((c) => (c.partner_id ? [{ code: c.partner_id, name: c.partner_name ?? "" }] : []));
}

export async function saveClient(fd: FormData) {
  return run(fd, async () => {
    const back = backTo(fd, "/clients");
    const me = await requireUser();
    const id = num(fd, "num");
    const name = text(fd, "partner_name", 45, "클라이언트명");
    const code = text(fd, "partner_id", 45, "코드");
    needClient(id, name, code);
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
    const gone = !(await deleteClient(c.num, async (db, c) => {
      const used = c.partner_id ? await clientProjectCount(c.partner_id, db) : 0;
      if (used) return `「${c.partner_name ?? ""}」${josa(String(c.partner_name ?? ""), "은는")} 프로젝트 ${used}건에 쓰이고 있어 삭제할 수 없습니다. 지우면 그 프로젝트를 고칠 때 클라이언트를 다시 골라야 합니다.`;
      // 리저브 장부는 클라이언트를 번호로 가리키고 전환 때도 비우지 않는다: 지우면 그 클라이언트의 잔액을 볼 곳이 없어진다
      const bills = await reserveBillsOfClient(c.num, db);
      return bills ? `「${c.partner_name ?? ""}」${josa(String(c.partner_name ?? ""), "은는")} 리저브 장부 계산서 ${bills}장에 적혀 있어 삭제할 수 없습니다.` : "";
    }, (db, c) => audit(me, { kind: "client", action: "삭제", num: c.num, title: c.partner_name ?? "", before: c }, db)));
    if (gone) redirect(withMsg(back, "이미 삭제된 클라이언트입니다."));
    redirect(withMsg(back, "삭제했습니다."));
  }, "/clients");
}
