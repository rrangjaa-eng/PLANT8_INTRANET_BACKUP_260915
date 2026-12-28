"use server";
import { reserveBillsOfClient } from "@/lib/repo/reserve";
import { audit } from "@/lib/audit";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { CLIENT_VER, clientByCode, clientByName, clientProjectCount, deleteClient, getClient, insertClient, similarClients, updateClient } from "@/lib/repo/masters";
import { backTo, FormError, num, str, text, withMsg } from "@/lib/form";
import { firstTime, run } from "@/lib/action";
import { checkSeen } from "@/lib/fresh";
import type { Db } from "@/lib/db";
import { josa } from "@/lib/josa";
import { similarLeft, similarNote, similarOk } from "@/lib/partnerRules";

/** 변경 기록에 남길 말: 함께 바꾼 프로젝트 */
const notes = (r: { moved: number; named: number; locked: number }) => [
  r.named ? `프로젝트 ${r.named}건의 클라이언트 이름도 함께 바꿈` : "",
  r.locked ? `승인이 끝난 프로젝트 ${r.locked}건은 예전 이름 그대로 둠` : "",
  r.moved ? `프로젝트 ${r.moved}건의 클라이언트 코드도 함께 바꿈` : "",
].filter(Boolean);

export async function saveClient(fd: FormData) {
  return run(fd, async () => {
    const back = backTo(fd, "/clients");
    const me = await requireUser();
    const id = num(fd, "num");
    // 두 번째 전송인지, 그사이 지워졌거나 남이 고쳤는지를 적은 값보다 먼저 본다(5차 검토 54·80). 지문은 저장할 때 잠근 뒤 다시 본다
    if (!id && !(await firstTime(fd))) redirect(withMsg(back, "이미 등록되었습니다."));
    const cur = id ? await getClient(id) : undefined;
    if (id && !cur) redirect(withMsg(back, "이미 삭제된 클라이언트입니다.", "error"));
    if (cur) checkSeen(str(fd, "_ver", 40), cur, CLIENT_VER);
    const name = text(fd, "partner_name", 45, "클라이언트명");
    const code = text(fd, "partner_id", 45, "코드");
    if (!code || !name) throw new FormError("클라이언트명과 코드를 입력해 주세요.");
    /** 겹치는 코드·이름은 클라이언트 저장 차례를 잡은 뒤에 본다: 두 사람이 동시에 등록해도 뒤 사람이 앞 사람 것을 본다 */
    const check = async (c: Db) => {
      const dup = await clientByCode(code, id, c);
      if (dup) throw new FormError(`코드 「${code}」${josa(String(code), "은는")} 이미 「${dup.partner_name ?? ""}」${josa(String(dup.partner_name ?? ""), "이가")} 쓰고 있습니다. 다른 코드를 적어 주세요.`);
      // 이름은 새로 적었거나 바꿨을 때만 본다 (예전부터 이름이 겹치던 클라이언트도 코드는 고칠 수 있게)
      if (name !== (cur?.partner_name ?? "").trim()) {
        const sameName = await clientByName(name, id, c);
        if (sameName) throw new FormError(`「${name}」${josa(name, "은는")} 이미 등록된 클라이언트입니다 (코드 ${sameName.partner_id ?? "없음"}). 목록에서 찾아 써 주세요.`);
        const left = similarLeft(await similarClients(name, id, c), similarOk(fd));
        if (left.length) throw new FormError(similarNote(left.map((x) => x.name), "클라이언트"));
      }
    };
    if (cur) {
      // 변경 기록은 저장과 같은 트랜잭션에서(동시-16)
      const { moved, named, locked } = await updateClient(id, str(fd, "_ver", 40), { name, code }, async (c, r) =>
        audit(me, { kind: "client", action: "수정", num: id, title: name, before: r.before, after: await getClient(id, c), note: notes(r).join(", ") || undefined }, c), check);
      const did = [named ? `새 이름으로 ${named}건` : "", moved ? `새 코드로 ${moved}건` : ""].filter(Boolean).join(", ");
      redirect(withMsg(back, "저장했습니다." + (did ? ` 이 클라이언트의 프로젝트도 ${did} 바꿨습니다.` : "") + (locked ? ` 관리팀·대표 승인이 끝난 프로젝트 ${locked}건은 예전 이름 그대로 두었습니다.` : "")));
    }
    await insertClient(name, code, (c, id) => audit(me, { kind: "client", action: "추가", num: id, title: name, after: { partner_name: name, partner_id: code } }, c), check);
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
    const gone = !(await deleteClient(c.num, str(fd, "_ver", 40), async (db, c) => {
      const used = await clientProjectCount(c.partner_id, db);
      if (used) return `「${c.partner_name ?? ""}」${josa(String(c.partner_name ?? ""), "은는")} 프로젝트 ${used}건에 쓰이고 있어 삭제할 수 없습니다. 지우면 그 프로젝트를 고칠 때 클라이언트를 다시 골라야 합니다.`;
      // 리저브 장부는 클라이언트를 번호로 가리키고 전환 때도 비우지 않는다: 지우면 그 클라이언트의 잔액을 볼 곳이 없어진다
      const bills = await reserveBillsOfClient(c.num, db);
      return bills ? `「${c.partner_name ?? ""}」${josa(String(c.partner_name ?? ""), "은는")} 리저브 장부 계산서 ${bills}장에 적혀 있어 삭제할 수 없습니다.` : "";
    }, (db, c) => audit(me, { kind: "client", action: "삭제", num: c.num, title: c.partner_name ?? "", before: c }, db)));
    if (gone) redirect(withMsg(back, "이미 삭제된 클라이언트입니다."));
    redirect(withMsg(back, "삭제했습니다."));
  }, "/clients");
}
