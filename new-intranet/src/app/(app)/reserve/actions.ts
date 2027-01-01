"use server";
/**
 * 리저브 장부 쓰기 (관리팀만. 12-24 사용자 결정). 규칙은 lib/reserveRules.ts, 저장은 lib/repo/reserve.ts.
 * 저장마다 같은 트랜잭션에서 변경 기록(kind "reserve")을 남긴다.
 */
import { redirect } from "next/navigation";
import { requireAdminTeam } from "@/lib/session";
import { backTo, FormError, idOf, intOf, num, str, text, withMsg } from "@/lib/form";
import { firstTime, run } from "@/lib/action";
import { keepResult } from "@/lib/once";
import { audit } from "@/lib/audit";
import type { Db } from "@/lib/db";
import { cutoverDone } from "@/lib/cutover";
import { won } from "@/lib/money";
import type { Member } from "@/lib/roles";
import { parseYmd, isoOf } from "@/lib/dates";
import { extraChange } from "@/lib/invoices";
import { removalEffect, RESERVE_MAX, SAME_OK, USE_KINDS, USE_STATES, type UseKind, type UseState } from "@/lib/reserveRules";
import {
  addReserve, addUse, deleteBill, deleteReserve, deleteUse, fixUse, getReserve, insertBill, needBill, needReserve, sameInvoiceLine, setUseState, updateBill, updateReserve,
  type Bill, type BillInput, type Reserve, type ReserveInput,
  listReserves,
} from "@/lib/repo/reserve";

const money = (fd: FormData, k: string, label: string, min = 1) => intOf(fd.get(k), label, { min, max: RESERVE_MAX });

function billOf(fd: FormData): BillInput {
  const client_num = num(fd, "client_num");
  if (!client_num) throw new FormError("클라이언트를 선택해 주세요.");
  const d = parseYmd(str(fd, "issue_date", 20));
  if (!d) throw new FormError("계산서 발행일을 입력해 주세요.");
  return {
    client_num, issue_date: isoOf(d), total: money(fd, "total", "계산서 금액"), memo: text(fd, "bill_memo", 300, "계산서 메모"),
    moved_from: idOf(fd.get("moved_from")) || null,
  };
}
function reserveOf(fd: FormData): ReserveInput {
  return {
    po_no: text(fd, "po_no", 60, "PO 번호"),
    amount: money(fd, "amount", "배정액"),
    from_pro_num: idOf(fd.get("from_pro_num")) || null,
    memo: text(fd, "memo", 300, "PO별 리저브 메모"),
  };
}

/** 지금 저장된 값을 기록에 적는 모양(적는 칸은 등록할 때와 같다). 수정 전 값과, 지울 때 남길 값에 쓴다 */
const billWas = (b: Bill) => ({ client_num: b.client_num, issue_date: b.issue_date, total: b.total, memo: b.memo, moved_from: b.moved.pro_num });
const reserveWas = (r: Reserve) => ({ po_no: r.po_no, amount: r.amount, from_pro_num: r.from_pro_num, memo: r.memo });

/** 저장 안내. 전환 뒤에는 이관·전환한 금액이 프로젝트 계산서 항목에 없으므로, 여기서 줄인 만큼은 어디에도 남지 않는다는 것을 알린다 */
const cutNote = async (less: number, pro: number | null | undefined, c: Db) =>
  less > 0 && pro && (await cutoverDone(c)) ? `저장했습니다. 줄인 ${won(less)}원이 프로젝트 매출이면 그 프로젝트의 계산서 항목에 입력해 주세요.` : "저장했습니다.";

/** 계산서 1장과 첫 PO별 리저브 등록 → 그 계산서 화면으로 */
export async function saveBill(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    if (!(await firstTime(fd))) redirect(withMsg("/reserve?tab=each", "이미 등록되었습니다. 저장이 두 번 전송되어 한 번만 등록했습니다."));
    const b = billOf(fd);
    const r = reserveOf(fd);
    let said = "등록했습니다.";
    const id = await insertBill(me, { ...b, move: str(fd, "move", 40) }, [r], async (c, billId, ids, out) => {
      await audit(me, { kind: "reserve", action: "추가", num: billId, pro: b.moved_from, title: "리저브 계산서", after: b }, c);
      await audit(me, { kind: "reserve", action: "추가", num: ids[0], pro: r.from_pro_num, title: `PO별 리저브 ${r.po_no}`.trim(), after: { bill_id: billId, ...r } }, c);
      if (out) {
        const [was, is] = extraChange(out.before.invoice_extra, out.after.invoice_extra);
        await audit(me, { kind: "project", action: "수정", num: out.after.pro_num, pro: out.after.pro_num, title: out.after.project_name ?? "", before: { ...out.before, invoice_extra: was }, after: { ...out.after, invoice_extra: is }, note: `계산서 항목 ${won(out.sum)}원을 「리저브」로 이관함` }, c);
        said = `등록했습니다. 프로젝트의 계산서 발행에서 ${won(out.sum)}원을 제외했습니다.`;
      }
      keepResult(said, `/reserve/bill/${billId}`);
    }, str(fd, SAME_OK, 20000));
    redirect(withMsg(`/reserve/bill/${id}`, said));
  }, "/reserve/new");
}

export async function editBill(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    const id = num(fd, "id");
    const back = backTo(fd, `/reserve/bill/${id}`);
    await needBill(id);
    const b = billOf(fd);
    let said = "";
    await updateBill(id, str(fd, "_ver", 40), b, async (c, before) => {
      await audit(me, { kind: "reserve", action: "수정", num: id, pro: b.moved_from, title: "리저브 계산서", before: billWas(before), after: b }, c);
      said = await cutNote(before.total - b.total, before.moved.pro_num ?? (await listReserves({ bill: id }, c)).find((r) => r.from_pro_num)?.from_pro_num, c);
    }, str(fd, SAME_OK, 20000), str(fd, "year_ok", 20000));
    redirect(withMsg(back, said));
  }, "/reserve");
}

const auditReserveGone = (me: Member, r: Reserve, c: Db) =>
  audit(me, { kind: "reserve", action: "삭제", num: r.id, pro: r.from_pro_num, title: `PO별 리저브 ${r.po_no}`.trim(), before: { bill_id: r.bill_id, ...reserveWas(r) } }, c);

export async function removeBill(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    const id = num(fd, "id");
    const done = await deleteBill(id, str(fd, "_ver", 40), async (c, before, list) => {
      await audit(me, { kind: "reserve", action: "삭제", num: id, pro: before.moved.pro_num, title: "리저브 계산서", before: { client: before.client_name, ...billWas(before) }, note: list.length ? `PO별 리저브 ${list.length}건(${list.map((r) => r.po_no || "PO 없음").join(", ")})도 함께 삭제함` : undefined }, c);
      // 함께 지운 PO별 리저브도 하나씩 지울 때와 같은 기록을 남긴다(기록만으로 되살릴 수 있게)
      for (const r of list) await auditReserveGone(me, r, c);
    });
    redirect(withMsg("/reserve?tab=each", done ? "삭제했습니다." : "이미 삭제된 계산서입니다."));
  }, "/reserve");
}

export async function saveReserve(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    const billId = num(fd, "bill_id");
    const id = num(fd, "id");
    const back = backTo(fd, id ? `/reserve/${id}` : `/reserve/bill/${billId}`);
    if (!id && !(await firstTime(fd))) redirect(withMsg(back, "이미 등록되었습니다."));
    await (id ? needReserve(id) : needBill(billId));
    const r = reserveOf(fd);
    let said = "";
    if (id) {
      await updateReserve(id, str(fd, "_ver", 40), r, async (c, before) => {
        await audit(me, { kind: "reserve", action: "수정", num: id, pro: r.from_pro_num, title: `PO별 리저브 ${r.po_no}`.trim(), before: reserveWas(before), after: r }, c);
        // 배정액만 줄이면 그 금액은 계산서에 남아 있다. 줄인 금액 안내는 계산서 금액을 줄일 때만 한다(editBill)
      });
      redirect(withMsg(back, "저장했습니다."));
    }
    await addReserve(me, billId, str(fd, "_ver", 40), r, async (c, newId) => {
      await audit(me, { kind: "reserve", action: "추가", num: newId, pro: r.from_pro_num, title: `PO별 리저브 ${r.po_no}`.trim(), after: { bill_id: billId, ...r } }, c);
      said = keepResult("PO별 리저브를 추가했습니다.", back);
    });
    redirect(withMsg(back, said));
  }, "/reserve");
}

export async function removeReserve(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    const id = num(fd, "id");
    const cur = await getReserve(id);
    const back = cur ? `/reserve/bill/${cur.bill_id}` : "/reserve?tab=each";
    const gone = await deleteReserve(id, str(fd, "_ver", 40), (c, before) => auditReserveGone(me, before, c));
    redirect(withMsg(back, gone ? "PO별 리저브를 삭제했습니다." : "이미 삭제된 PO별 리저브입니다."));
  }, "/reserve");
}

export async function saveUse(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    const reserveId = num(fd, "reserve_id");
    const back = backTo(fd, `/reserve/${reserveId}`);
    if (!(await firstTime(fd))) redirect(withMsg(back, "이미 등록했습니다."));
    await needReserve(reserveId);
    const kind = str(fd, "kind", 10) as UseKind;
    if (!(USE_KINDS as readonly string[]).includes(kind)) throw new FormError("종류를 다시 선택해 주세요.");
    const state = (str(fd, "state", 4) || "예정") as UseState;
    if (!(USE_STATES as readonly string[]).includes(state)) throw new FormError("예정·확정을 다시 선택해 주세요.");
    const amount = intOf(fd.get("use_amount"), "금액", { min: kind === "조정" ? -RESERVE_MAX : 1, max: RESERVE_MAX });
    const pro_num = kind === "사용" ? idOf(fd.get("pro_num")) || null : null;
    const basis = text(fd, "basis", 300, "근거");
    let said = "";
    await addUse(me, reserveId, str(fd, "_ver", 40), { kind, amount, pro_num, state, basis, done_ok: idOf(fd.get("done_ok")) }, async (c, id, saved) => {
      await audit(me, { kind: "reserve", action: "추가", num: id, pro: pro_num, title: `리저브 ${kind}`, after: { reserve_id: reserveId, kind, pro_num, amount, state: saved, basis } }, c);
      // 예전처럼 계산서 항목에 적어 둔 리저브 사용액이 남아 있으면 같은 매출이 두 번 들어간다. 같은 금액의 진짜 계산서일 수도 있어 막지 않고 알린다
      const same = kind === "사용" && pro_num && (await cutoverDone(c)) && (await sameInvoiceLine(pro_num, amount, c));
      said = keepResult(same ? `등록했습니다. 이 프로젝트의 계산서 항목에 같은 금액(${won(amount)}원)이 있습니다. 리저브 사용액으로 입력했던 항목이면 프로젝트 수정 화면에서 비워 주세요.` : "등록했습니다.", back);
    });
    redirect(withMsg(back, said));
  }, "/reserve");
}

export async function toggleUse(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    const id = num(fd, "id");
    // 돌아갈 곳은 그 PO별 리저브 화면(이 버튼이 있는 곳). 기준을 「/reserve」로 두면 「/reserve/7」은 기준 밖이라 늘 현황으로 튕겼다
    const back = backTo(fd, `/reserve/${num(fd, "reserve_id")}`);
    const state: UseState = fd.get("state") === "확정" ? "확정" : "예정";
    const changed = await setUseState(id, state, async (c, before) => {
      await audit(me, { kind: "reserve", action: "수정", num: id, pro: before.project.pro_num, title: "리저브 사용", before: { state: before.state }, after: { state } }, c);
    });
    redirect(withMsg(back, changed ? (state === "확정" ? "사용을 확정했습니다." : "사용 예정으로 되돌렸습니다.") : `이미 ${state}입니다.`));
  }, "/reserve");
}

/** 사용 내역의 금액 정정: 사유가 있어야 하고, 승인한 뒤에는 상태(확정)를 그대로 두고 금액만 바꾼다(repo fixUse) */
export async function correctUse(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    const id = num(fd, "id");
    const back = backTo(fd, `/reserve/${num(fd, "reserve_id")}`);
    const amount = money(fd, "fix_amount", "정정 금액");
    const why = text(fd, "fix_why", 300, "정정 사유");
    if (!why) throw new FormError("정정 사유를 입력해 주세요.");
    const changed = await fixUse(id, str(fd, "_ver", 40), amount, why, async (c, before) => {
      await audit(me, { kind: "reserve", action: "수정", num: id, pro: before.project.pro_num, title: "리저브 사용", before: { amount: before.amount }, after: { amount }, note: `금액 정정 사유: ${why}` }, c);
    });
    redirect(withMsg(back, changed ? "금액을 정정했습니다. 프로젝트의 계산서 합계에도 반영되었습니다." : "금액이 같아 바뀐 것이 없습니다."));
  }, "/reserve");
}

export async function removeUse(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    const id = num(fd, "id");
    // 돌아갈 곳은 그 PO별 리저브 화면(이 버튼이 있는 곳). 기준을 「/reserve」로 두면 「/reserve/7」은 기준 밖이라 늘 현황으로 튕겼다
    const back = backTo(fd, `/reserve/${num(fd, "reserve_id")}`);
    const gone = await deleteUse(id, str(fd, "_ver", 40), async (c, before) => {
      await audit(me, { kind: "reserve", action: "삭제", num: id, pro: before.project.pro_num, title: `리저브 ${before.kind}`, before: { reserve_id: before.reserve_id, kind: before.kind, pro_num: before.project.pro_num, amount: before.amount, state: before.state, basis: before.basis } }, c);
    });
    redirect(withMsg(back, gone ? `기록을 삭제했습니다. 잔액이 그만큼 ${removalEffect(gone.amount).done}.` : "이미 삭제된 기록입니다."));
  }, "/reserve");
}
