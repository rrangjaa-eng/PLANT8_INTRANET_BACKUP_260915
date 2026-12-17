"use server";
import { yearInRange } from "@/lib/dates";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { all, FormError, idOf, intOf, num, qs, safePath, str, text, withMsg } from "@/lib/form";
import { run } from "@/lib/action";
import { one, tx, type Db } from "@/lib/db";
import { isAdminTeam, type Member } from "@/lib/roles";
import { audit } from "@/lib/audit";
import { getProject } from "@/lib/repo/projects";
import { deleteLedger, getLedger, saveLedger, type LedgerValue } from "@/lib/repo/ledger";
import { MAX_LEDGER } from "@/lib/money";

const MAX = MAX_LEDGER;

async function gate(): Promise<Member> {
  const me = await requireUser();
  if (!isAdminTeam(me)) throw new FormError("회계 원장 금액은 관리팀만 적을 수 있습니다.");
  return me;
}

function yearOf(fd: FormData): number {
  const y = num(fd, "year");
  if (!yearInRange(y)) throw new FormError("년도를 다시 골라 주세요.");
  return y;
}

/** 빈칸은 「적지 않음」(null), 숫자는 그대로. 취소·환불로 음수가 될 수 있어 - 를 받는다 */
const amount = (raw: FormDataEntryValue | null, label: string): number | null =>
  String(raw ?? "").trim() === "" ? null : intOf(raw, label, { min: -MAX, max: MAX });

const shown = (v: LedgerValue | undefined) => ({
  ledger_sales: v?.sales === null || v?.sales === undefined ? "" : Number(v.sales).toLocaleString("ko-KR"),
  ledger_cost: v?.cost === null || v?.cost === undefined ? "" : Number(v.cost).toLocaleString("ko-KR"),
  ledger_memo: v?.memo ?? "",
});

/** 화면이 처음 보여 준 값과 견줄 지문 (바뀐 줄만 저장하려고 쓴다) */
const sig = (v: { sales: number | null; cost: number | null; memo: string } | undefined) =>
  v ? `${v.sales === null ? "" : Number(v.sales)}|${v.cost === null ? "" : Number(v.cost)}|${v.memo}` : "";

/** was: 화면이 처음 보여 준 값의 지문. 주면 저장 직전 DB 값(잠가서 읽음)과 견주어, 그사이 다른 사람이 고쳤으면 덮지 않고 멈춘다 */
async function saveOne(me: Member, year: number, proNum: number, v: LedgerValue, label: string, db?: Db, was?: string): Promise<boolean> {
  const p = await getProject(proNum, db);
  if (!p) throw new FormError(`${label}: 프로젝트를 찾을 수 없습니다. 이미 삭제되었을 수 있습니다.`);
  if (v.sales === null && v.cost === null)
    throw new FormError(`${label}: 회계 원장 매출이나 비용을 적어 주세요. 대조표에서 빼려면 그 줄의 휴지통을 누릅니다.`);
  const before = was !== undefined && db
    ? await one<LedgerValue>("SELECT sales, cost, memo FROM app_ledger WHERE year = ? AND pro_num = ? FOR UPDATE", [year, proNum], db)
    : await getLedger(year, proNum, db);
  if (was !== undefined && sig(before) !== was)
    throw new FormError(`${label}: 이 화면을 연 뒤에 다른 사람이 고쳤습니다. 아무 줄도 저장하지 않았습니다. 화면을 새로 불러와 다시 적어 주세요.`);
  const eq = (x: number | null | undefined, y: number | null) => (x === null || x === undefined ? y === null : y !== null && Number(x) === y);
  if (before && eq(before.sales, v.sales) && eq(before.cost, v.cost) && before.memo === v.memo) return false;
  await saveLedger(year, proNum, v, me, db);
  await audit(me, {
    kind: "project", action: before ? "수정" : "추가", num: proNum, pro: proNum, title: p.project_name ?? "",
    before: shown(before), after: shown(v), note: `${year}년 회계 원장 대조표`,
  }, db);
  return true;
}

/** 대조표에 프로젝트 넣기 (찾기 결과의 한 줄) */
export async function addLedger(fd: FormData) {
  return run(fd, async () => {
    const me = await gate();
    const year = yearOf(fd);
    const proNum = num(fd, "pro_num");
    await saveOne(me, year, proNum, { sales: amount(fd.get("sales"), "회계 원장 매출"), cost: amount(fd.get("cost"), "회계 원장 비용"), memo: text(fd, "memo", 300, "비용 메모") }, "넣으려는 프로젝트");
    redirect(withMsg("/ledger" + qs({ year }), "대조표에 넣었습니다."));
  }, "/ledger");
}

/**
 * 대조표 표 전체 저장. 내가 이 화면에서 고친 줄만 저장한다(손대지 않은 줄은 그사이 다른 사람이 고친 값을 덮지 않는다).
 * 한 묶음으로 저장해 중간에 실패하면 아무 줄도 저장되지 않는다.
 */
export async function saveLedgerAll(fd: FormData) {
  return run(fd, async () => {
    const me = await gate();
    const year = yearOf(fd);
    const back = safePath(str(fd, "back", 1000), "/ledger" + qs({ year }));
    const nums = [...new Set(all(fd, "pro").map(idOf).filter((n) => n > 0))];
    if (!nums.length) redirect(withMsg(back, "저장할 줄이 없습니다."));
    // 먼저 모두 읽어 잘못 적은 칸이 있으면 아무것도 저장하지 않는다
    const vals = nums.map((n, i) => ({
      n,
      v: { sales: amount(fd.get(`sales_${n}`), `${i + 1}번째 줄 회계 원장 매출`), cost: amount(fd.get(`cost_${n}`), `${i + 1}번째 줄 회계 원장 비용`), memo: text(fd, `memo_${n}`, 300, `${i + 1}번째 줄 비용 메모`) },
      label: `${i + 1}번째 줄`,
    }));
    for (const x of vals) if (x.v.sales === null && x.v.cost === null) throw new FormError(`${x.label}: 회계 원장 매출이나 비용을 적어 주세요. 대조표에서 빼려면 그 줄의 휴지통을 누릅니다.`);
    const mine = vals.filter((x) => !fd.has(`was_${x.n}`) || String(fd.get(`was_${x.n}`)) !== sig(x.v));
    if (!mine.length) redirect(withMsg(back, "바뀐 내용이 없습니다."));
    const changed = await tx(async (c) => {
      let n = 0;
      for (const x of mine) if (await saveOne(me, year, x.n, x.v, x.label, c, fd.has(`was_${x.n}`) ? String(fd.get(`was_${x.n}`)) : undefined)) n++;
      return n;
    });
    redirect(withMsg(back, changed ? `저장했습니다. (바뀐 줄 ${changed}건)` : "바뀐 내용이 없습니다."));
  }, "/ledger");
}

/** 대조표에서 빼기 (적어 둔 회계 원장 금액만 지운다. 프로젝트 기록은 그대로) */
export async function removeLedger(fd: FormData) {
  return run(fd, async () => {
    const me = await gate();
    const year = yearOf(fd);
    const proNum = num(fd, "pro_num");
    const back = safePath(str(fd, "back", 1000), "/ledger" + qs({ year }));
    const before = await getLedger(year, proNum);
    if (!before) redirect(withMsg(back, "이미 대조표에서 뺀 프로젝트입니다."));
    await deleteLedger(year, proNum);
    const p = await getProject(proNum);
    await audit(me, { kind: "project", action: "수정", num: proNum, pro: proNum, title: p?.project_name ?? "", before: shown(before), after: shown(undefined), note: `${year}년 회계 원장 대조표에서 뺌 (프로젝트 기록은 그대로)` });
    redirect(withMsg(back, "대조표에서 뺐습니다. 프로젝트 기록은 그대로입니다."));
  }, "/ledger");
}
