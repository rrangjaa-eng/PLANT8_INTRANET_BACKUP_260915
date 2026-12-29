/**
 * 저장된 페이먼트 한 건을 화면에 보일 때 읽는 것 전부. 페이먼트 화면·인쇄본·증빙 바로 보기가 모두 이것으로 읽는다.
 * 한 시점(db.snapshot)에서 읽어, 읽는 사이 누가 고쳐 저장해도 옛 지급 금액 곁에 새 세액·계좌·증빙이 섞여 보이거나 인쇄되지 않는다.
 * 볼 수 있는 사람인지는 부르는 쪽이 본다(화면은 guards.projectOfPayment, 증빙은 paymentFiles).
 */
import "server-only";
import { snapshot } from "../db";
import { frozenCalcs, getPayment, paymentAmount, signers } from "./payments";
import { paymentAccount } from "./accounts";
import { getLines } from "./lines";
import { approvalLog, getProject } from "./projects";
import { parts } from "./paymentAudit";
import { changedSinceReject } from "./paymentReject";
import { filesOfPayment } from "./paymentFiles";
import { yes } from "../flags";

/** 없으면 undefined */
export async function readPayment(num: number) {
  if (!(num > 0)) return undefined;
  return snapshot(async (c) => {
    const p = await getPayment(num, c);
    if (!p) return undefined;
    return {
      p,
      due: p.due_date ?? "",
      project: await getProject(p.pro_num, c),
      lines: await getLines(p.pro_num, p.line_nums, c),
      account: paymentAccount(p),
      amount: await paymentAmount(num, c),
      frozen: (await frozenCalcs([num], c)).get(num),
      dateReason: parts(p.body_reason)[0] ?? "",
      files: await filesOfPayment(num, c),
      changed: await changedSinceReject(p, c),
      log: await approvalLog("payment", num, c),
      signs: await signers(num, { leader: yes(p.REQ_MANAGER), admin: yes(p.REQ_ADMIN), ceo: yes(p.REQ_CEO), leaderName: p.REQ_MANAGER_NAME }, c),
    };
  });
}
