"use server";
import { reserveBillsOfClient } from "@/lib/repo/reserve";
import { audit } from "@/lib/audit";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { CLIENT_VER, clientByCode, clientByName, clientProjectCount, deleteClient, getClient, insertClient, similarClients, updateClient } from "@/lib/repo/masters";
import { backTo, FormError, num, str, text, withMsg } from "@/lib/form";
import { firstTime, reply, run, type Reply } from "@/lib/action";
import { keepResult } from "@/lib/once";
import { checkSeen } from "@/lib/fresh";
import type { Db } from "@/lib/db";
import type { Member } from "@/lib/roles";
import { josa } from "@/lib/josa";
import { clientCodeProblem } from "@/lib/oddValues";
import { similarLeft, similarNote, similarOk } from "@/lib/partnerRules";

/** 변경 기록에 남길 말: 함께 바꾼 프로젝트 */
const notes = (r: { moved: number; named: number; locked: number }) => [
  r.named ? `프로젝트 ${r.named}건의 클라이언트 이름도 함께 바꿈` : "",
  r.locked ? `승인이 끝난 프로젝트 ${r.locked}건은 예전 이름 그대로 둠` : "",
  r.moved ? `프로젝트 ${r.moved}건의 클라이언트 코드도 함께 바꿈` : "",
].filter(Boolean);

/** was: 저장된 코드. 새로 적거나 바꾼 코드만 글자를 본다 */
function needClient(name: string, code: string, was?: string | null) {
  if (!code || !name) throw new FormError("클라이언트명과 코드를 입력해 주세요.", [...(name ? [] : [{ name: "partner_name" }]), ...(code ? [] : [{ name: "partner_id" }])]);
  const bad = clientCodeProblem(code, was ?? "");
  if (bad) throw new FormError(bad, { name: "partner_id", why: bad });
}
/**
 * 겹치는 코드·이름과 비슷한 이름. 등록 화면과 프로젝트 화면의 「새로 등록」이 같이 쓴다.
 * 클라이언트 저장 차례를 잡은 뒤에 본다: 두 사람이 동시에 등록해도 뒤 사람이 앞 사람 것을 본다.
 * cur: 고치는 클라이언트. ok: 「위와 다른 클라이언트입니다」 표시. similar: 비슷한 이름이 있을 때의 안내
 */
const takenCheck = (name: string, code: string, ok: string, cur?: { num: number; partner_name: string | null }, similar = (names: string[]) => similarNote(names, "클라이언트")) => async (c: Db) => {
  const id = cur?.num ?? 0;
  const dup = await clientByCode(code, id, c);
  if (dup) throw new FormError(`코드 「${code}」${josa(code, "은는")} 이미 「${dup.partner_name ?? ""}」${josa(String(dup.partner_name ?? ""), "이가")} 사용하고 있습니다. 다른 코드를 입력해 주세요.`, { name: "partner_id" });
  // 이름은 새로 적었거나 바꿨을 때만 본다 (예전부터 이름이 겹치던 클라이언트도 코드는 고칠 수 있게)
  if (name === (cur?.partner_name ?? "").trim()) return;
  const sameName = await clientByName(name, id, c);
  if (sameName) throw new FormError(`「${name}」${josa(name, "은는")} 이미 등록된 클라이언트입니다 (코드 ${sameName.partner_id ?? "없음"}). 새로 등록하지 말고 목록에 있는 클라이언트를 사용해 주세요.`, { name: "partner_name" });
  const left = similarLeft(await similarClients(name, id, c), ok);
  if (left.length) throw new FormError(similar(left.map((x) => x.name)), { name: "partner_name" });
};
/** done: 같은 트랜잭션의 끝에서 할 일(첫 결과 남기기) */
const addClient = (me: Member, name: string, code: string, check: (c: Db) => Promise<unknown>, done: () => unknown) =>
  insertClient(name, code, async (c, id) => {
    await audit(me, { kind: "client", action: "추가", num: id, title: name, after: { partner_name: name, partner_id: code } }, c);
    done();
  }, check);

export type ClientReply = Reply & {
  /** 고를 클라이언트: 방금 등록한 것, 또는 이름·코드가 모두 같아 이미 있던 것 */ pick?: ClientItem;
  /** 이름·코드가 겹치거나 이름이 비슷해 거절됐을 때 그 클라이언트들. 연 뒤에 등록된 것이면 화면 목록에 없으므로 더해 준다(고르지는 않는다) */ taken?: ClientItem[];
};
export type ClientItem = { code: string; name: string };

/** 「새로 등록」 창에는 비슷한 이름을 확인하는 표시 칸이 없으므로, 다른 곳이면 표시 칸이 있는 클라이언트 화면으로 안내한다 */
const similarInAsk = (names: string[]) =>
  `비슷한 이름의 클라이언트가 이미 있습니다: ${[...new Set(names)].slice(0, 5).map((n) => `「${n}」`).join(", ")}. 같은 클라이언트면 목록에서 선택해 주시고, 다른 클라이언트면 「클라이언트」 화면에서 등록해 주세요.`;

/** 프로젝트 등록 화면의 「새로 등록」 창: 화면을 옮기지 않고 등록만 한다(ProjectPairs) */
export async function registerClient(fd: FormData): Promise<ClientReply> {
  let name = "", code = "";
  const r = await reply([...fd.values()], async () => {
    const me = await requireUser();
    // 이미 저장한 전송이면 firstTime 이 여기서 끝낸다: 그때도 아래에서 그 클라이언트를 고를 수 있게 이름·코드를 먼저 읽어 둔다
    name = str(fd, "partner_name");
    code = str(fd, "partner_id");
    if (!(await firstTime(fd))) return { ok: true, msg: "이미 등록되었습니다." };
    name = text(fd, "partner_name", 45, "클라이언트명");
    code = text(fd, "partner_id", 45, "코드");
    needClient(name, code);
    await addClient(me, name, code, takenCheck(name, code, similarOk(fd), undefined, similarInAsk), () => keepResult("등록했습니다."));
    return { ok: true, msg: "등록했습니다." };
  }, fd.get("_once"));
  if (!name || !code) return r;
  if (r.ok) return { ...r, pick: { code, name } };
  // 다른 사람이 막 등록했거나, 앞서 등록되고 답만 끊긴 것일 수 있다
  const taken = await clientsLike(name, code).catch(() => []);
  const pick = taken.find((c) => c.name === name && c.code === code);
  return pick ? { ok: true, msg: "이미 등록된 클라이언트입니다.", settled: true, pick } : { ...r, taken };
}
/** 코드가 같거나 이름이 같거나 비슷한 클라이언트(takenCheck 와 같은 기준). 프로젝트의 클라이언트는 코드로 고르므로 코드가 있는 것만 */
async function clientsLike(name: string, code: string): Promise<ClientItem[]> {
  const [byCode, byName] = await Promise.all([clientByCode(code), similarClients(name)]);
  const items = [...(byCode ? [{ num: byCode.num, name: byCode.partner_name, code: byCode.partner_id }] : []), ...byName.filter((c) => c.num !== byCode?.num)];
  return items.flatMap((c) => (c.code ? [{ code: c.code, name: c.name ?? "" }] : []));
}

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
    needClient(name, code, cur?.partner_id);
    const check = takenCheck(name, code, similarOk(fd), cur);
    if (cur) {
      // 변경 기록은 저장과 같은 트랜잭션에서(동시-16)
      const { moved, named, locked } = await updateClient(id, str(fd, "_ver", 40), { name, code }, async (c, r) =>
        audit(me, { kind: "client", action: "수정", num: id, title: name, before: r.before, after: await getClient(id, c), note: notes(r).join(", ") || undefined }, c), check);
      const did = [named ? `새 이름으로 ${named}건` : "", moved ? `새 코드로 ${moved}건` : ""].filter(Boolean).join(", ");
      redirect(withMsg(back, "저장했습니다." + (did ? ` 이 클라이언트의 프로젝트도 ${did} 바꿨습니다.` : "") + (locked ? ` 관리팀·대표 승인이 끝난 프로젝트 ${locked}건은 예전 이름 그대로 두었습니다.` : "")));
    }
    await addClient(me, name, code, check, () => keepResult("등록했습니다.", back));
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
      if (used) return `「${c.partner_name ?? ""}」${josa(String(c.partner_name ?? ""), "은는")} 프로젝트 ${used}건에 사용 중이어서 삭제할 수 없습니다. 삭제하면 그 프로젝트를 수정할 때 클라이언트를 다시 선택해야 합니다.`;
      // 리저브 장부는 클라이언트를 번호로 가리킨다: 지우면 그 클라이언트의 잔액을 볼 곳이 없어진다
      const bills = await reserveBillsOfClient(c.num, db);
      return bills ? `「${c.partner_name ?? ""}」${josa(String(c.partner_name ?? ""), "은는")} 리저브 장부 계산서 ${bills}장에 입력되어 있어 삭제할 수 없습니다.` : "";
    }, (db, c) => audit(me, { kind: "client", action: "삭제", num: c.num, title: c.partner_name ?? "", before: c }, db)));
    if (gone) redirect(withMsg(back, "이미 삭제된 클라이언트입니다."));
    redirect(withMsg(back, "삭제했습니다."));
  }, "/clients");
}
