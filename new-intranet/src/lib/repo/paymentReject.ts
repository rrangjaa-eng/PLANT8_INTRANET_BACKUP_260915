import { exec, pool, rows, type Db } from "../db";
import { showDate } from "../dates";
import { won } from "../money";
import { lastRejectOf } from "../rules";
import type { LineRow } from "./lines";
import { parts, payAccountText } from "./paymentAudit";
import type { Payment } from "./payments";

/**
 * 「반려 뒤 바뀐 것」(여러 명이 쓸 때 보고서 11번): 반려할 때의 내용을 app_payment_reject 에 적어 두고, 다시 올라오면 결재 화면이 지금과 견준다.
 * 대표 승인까지 끝나면 지운다. 보이기만 하고 승인을 막지 않는다.
 */
const SNAP_LABEL: Record<string, string> = {
  company: "업체명", money: "지급 금액", tax: "세금 구분", supply: "공급가", taxAmount: "세액",
  name: "업체 담당자", phone: "연락처", account: "입금 계좌", date: "지급희망일", reason: "지급희망일 사유", remark: "세부사항",
};
/** 결재자가 보는 견적 줄의 칸 (견적가는 단가×수량×일이라 따로 두지 않는다). 업체·단가·수량·일은 뒤에 더한 칸이라 예전 사본에는 없다 */
const LINE_LABEL = { name: "항목 분류", company: "업체", price: "단가", qty: "수량", day: "일", execute: "실행가" } as const;
type LineSnap = Partial<Record<keyof typeof LINE_LABEL, string>>;
/** files: 붙은 증빙(파일 번호 → 종류·이름). 증빙 첨부가 생기기 전 사본에는 없다 */
type Snap = { v: Record<string, string>; lines: Record<string, LineSnap>; files?: Record<string, string> };
type Files = Record<string, string>;

/** 묶인 견적 줄을 한 번에 읽는다 (줄 번호 → 줄) */
async function linesOf(pays: Payment[], db: Db): Promise<Map<number, LineRow>> {
  const nums = [...new Set(pays.flatMap((p) => p.line_nums))];
  if (!nums.length) return new Map();
  return new Map((await rows<LineRow>(`SELECT * FROM QUOTATION_LINE WHERE num IN (${nums.map(() => "?").join(",")})`, nums, db)).map((l) => [Number(l.num), l]));
}

/** 붙은 증빙을 한 번에 읽는다 (페이먼트 번호 → 파일들) */
async function filesOf(pays: Payment[], db: Db): Promise<Map<number, Files>> {
  const nums = pays.map((p) => Number(p.num)), out = new Map<number, Files>();
  if (!nums.length) return out;
  const got = await rows<{ pay_num: number; id: number; kind: string; name: string }>(
    `SELECT L.pay_num, F.id, F.kind, F.name FROM app_payment_file L JOIN app_file F ON F.id = L.file_id WHERE L.pay_num IN (${nums.map(() => "?").join(",")}) ORDER BY F.id`, nums, db);
  for (const f of got) out.set(Number(f.pay_num), { ...out.get(Number(f.pay_num)), [f.id]: `${f.kind} ${f.name}` });
  return out;
}

function snapOf(p: Payment, all: Map<number, LineRow>, files: Files = {}): Snap {
  const [supply = "", taxAmount = ""] = parts(p.body_amount);
  const account = (payAccountText(p) ?? "").trim();
  const t = (x: string | null) => (x ?? "").trim();
  const lines: Snap["lines"] = {};
  for (const n of p.line_nums) {
    const l = all.get(Number(n));
    if (l && Number(l.pro_num) === Number(p.pro_num))
      lines[n] = { name: `${l.cate1_name ?? ""} / ${l.cate2_name ?? ""}`, company: t(l.quo_company), price: won(l.quo_price ?? 0), qty: won(l.quo_soo ?? 0), day: won(l.quo_day ?? 0), execute: won(l.quo_execute ?? 0) };
  }
  return {
    v: {
      company: t(p.com_name), money: won(p.pay_money ?? ""), tax: t(p.tax), supply: supply && won(supply), taxAmount: taxAmount && won(taxAmount),
      name: t(p.pay_name), phone: t(p.pay_phone), account, date: showDate(p.pay_date), reason: parts(p.body_reason)[0] ?? "", remark: t(p.remark),
    },
    lines,
    files,
  };
}

/** 반려하는 트랜잭션 안에서, 반려 기록을 남긴 바로 뒤에 그때 내용을 적어 둔다 (전에 적은 것은 바꾼다). rejected_at 은 그 반려 기록의 때와 같다: 어느 반려의 사본인지 이것으로 안다 */
export async function keepRejected(p: Payment, db: Db) {
  await exec(
    `REPLACE INTO app_payment_reject (pay_num, snap, rejected_at)
     SELECT target_num, ?, created_at FROM app_approval_log WHERE target = 'payment' AND target_num = ? ORDER BY id DESC LIMIT 1`,
    [JSON.stringify(snapOf(p, await linesOf([p], db), (await filesOf([p], db)).get(Number(p.num)))), p.num],
    db,
  );
}
export const dropRejected = (num: number, db: Db) => exec("DELETE FROM app_payment_reject WHERE pay_num = ?", [num], db);

export type Changed = { label: string; before: string; after: string };
/**
 * 마지막 반려 때와 지금이 다른 칸 (페이먼트 번호 → 바뀐 것). 반려한 적이 없거나, 사본이 마지막 반려(반려 안내와 같은 규칙: rules.lastRejectOf)의 것이 아니면 넣지 않는다. 바뀐 것이 없으면 빈 배열.
 * 여러 건을 한 번에 읽는다: 요청서 화면은 한 건, 결재 대기·목록은 보이는 건 모두
 */
export async function changedSinceRejects(pays: Payment[], db: Db = pool()): Promise<Map<number, Changed[]>> {
  const out = new Map<number, Changed[]>();
  if (!pays.length) return out;
  const nums = pays.map((p) => Number(p.num)), marks = nums.map(() => "?").join(",");
  const kept = new Map((await rows<{ pay_num: number; snap: string; rejected_at: string }>(`SELECT pay_num, snap, rejected_at FROM app_payment_reject WHERE pay_num IN (${marks})`, nums, db)).map((r) => [Number(r.pay_num), r]));
  if (!kept.size) return out;
  const logs = await rows<{ target_num: number; action: string; reason: string | null; created_at: string }>(
    `SELECT target_num, action, reason, created_at FROM app_approval_log WHERE target = 'payment' AND target_num IN (${marks}) ORDER BY id ASC`, nums, db);
  const fresh = pays.filter((p) => {
    const r = kept.get(Number(p.num));
    return r && String(lastRejectOf(logs.filter((l) => Number(l.target_num) === Number(p.num)))?.created_at) === String(r.rejected_at);
  });
  const lines = await linesOf(fresh, db), files = await filesOf(fresh, db);
  for (const p of fresh) out.set(Number(p.num), diff(JSON.parse(kept.get(Number(p.num))!.snap) as Snap, snapOf(p, lines, files.get(Number(p.num)))));
  return out;
}
export const changedSinceReject = async (p: Payment, db: Db = pool()): Promise<Changed[] | null> => (await changedSinceRejects([p], db)).get(Number(p.num)) ?? null;

function diff(was: Snap, now: Snap): Changed[] {
  const out: Changed[] = [];
  for (const [k, label] of Object.entries(SNAP_LABEL))
    if ((was.v[k] ?? "") !== (now.v[k] ?? "")) out.push({ label, before: was.v[k] ?? "", after: now.v[k] ?? "" });
  for (const n of new Set([...Object.keys(was.lines), ...Object.keys(now.lines)])) {
    const b = was.lines[n], a = now.lines[n];
    // 분류가 같은 줄이 여럿이어도 어느 줄인지 알게 화면 표의 번호를 함께 적는다
    const at = `(${n}번 ${(a ?? b).name})`;
    if (!a || !b) out.push({ label: `항목 ${at}`, before: b ? `실행가 ${b.execute}` : "", after: a ? `실행가 ${a.execute}` : "항목 지워짐" });
    // 예전 사본에 없는 칸은 그때 값을 모르므로 견주지 않는다
    else for (const [k, label] of Object.entries(LINE_LABEL) as [keyof LineSnap, string][])
      if (b[k] !== undefined && b[k] !== a[k]) out.push({ label: `${label} ${at}`, before: b[k]!, after: a[k] ?? "" });
  }
  // 증빙을 적지 않은 예전 사본이면 그때 무엇이 붙어 있었는지 모르므로 견주지 않는다
  const had = was.files, has = now.files ?? {};
  for (const id of had ? new Set([...Object.keys(had), ...Object.keys(has)]) : [])
    if (had![id] !== has[id]) out.push({ label: `증빙 (파일 ${id}번)`, before: had![id] ?? "", after: has[id] ?? "제외됨" });
  return out;
}
