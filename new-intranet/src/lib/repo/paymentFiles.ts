/**
 * 페이먼트 증빙 파일(app_file·app_payment_file). 누가 보고 올리고 뺄 수 있는지, 언제 지우는지의 규칙은 여기 한 곳이다.
 *   - 보기: 그 페이먼트를 볼 수 있는 사람(프로젝트 권한 + paymentVisible). 저장 전 파일은 올린 사람만.
 *   - 올리기: 등록자와 관리팀·대표. 승인이 난 뒤에는 추가만 되고(「승인 뒤 추가」로 표시) 제외·종류 바꾸기는 안 된다(12-28 사용자 결정).
 *     반려되면 승인이 모두 풀려 처음부터 다시 결재하므로 다시 제외할 수 있다(잘못된 증빙을 바꾸는 것이 반려의 뜻). 뺀 것은 변경 기록에 남는다.
 *   - 저장 전 페이먼트의 파일은 「프로젝트 + 묶은 항목」 지문과 올린 사람으로 잡아 두었다가, 저장할 때 그 페이먼트에 붙인다.
 *     저장이 거절되거나 화면을 닫았다 다시 열어도, 휴대폰으로 올리고 PC 로 저장해도 남아 있다.
 *   - 지우기: 페이먼트에서 떨어진 지 UNLINKED_KEEP_DAYS 일, 올린 지 FILE_KEEP_YEARS 년(pruneFiles).
 */
import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { crc32 } from "node:zlib";
import { exec, nowKst, one, pool, rows, tx, type Db } from "../db";
import { FormError } from "../form";
import { canSeeProject, isMgmt, sameId, type Member } from "../roles";
import { linkedExecSum, paymentEditable } from "../rules";
import { audit } from "../audit";
import { logError } from "../log";
import { kstYear } from "../dates";
import { storedAmount, won } from "../money";
import { getSettings } from "../settings";
import { savesBlocked } from "../cutover";
import { taxNameOf } from "../taxFormula";
import { savedAmounts } from "../payAmount";
import { putFile, removeFile } from "../fileStore";
import {
  BAD_TYPE, cleanFileName, FILE_KEEP_YEARS, HEIC_TYPE, isHeic, MAX_FILE_BYTES, MAX_DRAFT_FILES, MAX_FILES, maxFiles, sniffMime, TOO_BIG, tooMany, UNLINKED_KEEP_DAYS,
  type FileKind, type FileView, type PayFacts,
} from "../fileKinds";
import {
  anyPaymentFor, execSum, getPayment, inList, lockLines, lockPayment, PAYMENT_LOCK_TX, paymentAmount, paymentsForProject, paymentVisible, visiblePaymentNums, type Payment,
} from "./payments";
import { paymentAccount } from "./accounts";
import { getLines } from "./lines";
import { getProject, type Project } from "./projects";

type FileRow = {
  id: number; /** 비었으면 내용을 지운 것 */ obj_key: string | null; name: string; mime: string; bytes: number; crc32: number; kind: string; draft_key: string | null;
  by_id: string; by_name: string; uploaded_at: string; purged_at: string | null; pay_num: number | null; late: number | null;
};
const SELECT = "SELECT F.*, L.pay_num, L.late FROM app_file F LEFT JOIN app_payment_file L ON L.file_id = F.id";
const viewOf = (f: FileRow): FileView => ({
  id: Number(f.id), name: f.name, mime: f.mime, bytes: Number(f.bytes), kind: f.kind, by: f.by_name, at: String(f.uploaded_at).slice(0, 16), late: !!Number(f.late), gone: !!f.purged_at,
});

const NO_PAY = "페이먼트를 찾을 수 없습니다. 그사이 삭제되었을 수 있습니다.";
const NO_FILE = "첨부 파일을 찾을 수 없습니다. 그사이 제외되었을 수 있습니다.";
const NO_LINES = "파일을 첨부할 항목을 찾을 수 없습니다. 실행가·페이먼트 등록 화면에서 다시 골라 주세요.";
const UNKNOWN = "확인할 수 없음";
const NOT_YOURS = "등록자와 관리팀·대표만 파일을 첨부하거나 제외할 수 있습니다.";
const LOCKED = "승인이 난 페이먼트의 증빙은 제외하거나 바꿀 수 없습니다. 추가만 할 수 있습니다.";

/** 페이먼트를 저장하는 사람과 같은 규칙: 등록자 본인과 관리팀·대표 */
export const canWritePayment = (me: Member, p: Pick<Payment, "pay_wirteid">) => sameId(p.pay_wirteid, me.neo_id) || isMgmt(me);

/** 어디에 붙은 파일인가: 저장된 페이먼트 또는 아직 저장하지 않은 페이먼트(프로젝트 + 묶은 항목) */
export type Target = { pay: number } | { pro: number; lines: number[] };
export const draftKey = (pro: number, lines: number[]) =>
  createHash("sha256").update(`${pro}:${[...new Set(lines)].sort((a, b) => a - b).join(",")}`).digest("hex");

/** 볼 수 있는 페이먼트만 돌려준다 */
async function visiblePayment(me: Member, num: number): Promise<{ p: Payment; project: Project }> {
  const p = num > 0 ? await getPayment(num) : undefined;
  const project = p ? await getProject(p.pro_num) : undefined;
  // 볼 수 없는 것과 없는 것을 같은 말로 답한다(번호를 훑어 있는지 알아낼 수 없게)
  if (!p || !project || !canSeeProject(me, project) || !(await paymentVisible(me, p))) throw new FormError(NO_PAY);
  return { p, project };
}

export const filesOfPayment = async (num: number, db: Db = pool()): Promise<FileView[]> =>
  (await rows<FileRow>(`${SELECT} WHERE L.pay_num = ? ORDER BY F.id`, [num], db)).map(viewOf);
export const filesOfDraft = async (me: Member, pro: number, lines: number[], db: Db = pool()): Promise<FileView[]> =>
  (await rows<FileRow>(`${SELECT} WHERE F.draft_key = ? AND F.by_id = ? AND L.file_id IS NULL AND F.purged_at IS NULL ORDER BY F.id`, [draftKey(pro, lines), me.neo_id], db)).map(viewOf);

/** 증빙과 함께 볼 지급 내용: 증빙의 금액·계좌와 바로 견줄 수 있게 */
export async function viewPayment(me: Member, num: number): Promise<{ files: FileView[]; facts: PayFacts }> {
  const { p, project } = await visiblePayment(me, num);
  const [files, fixed, lines, acc, st] = await Promise.all([
    filesOfPayment(num), paymentAmount(num), getLines(p.pro_num, p.line_nums), paymentAccount(num, p.pay_account), getSettings(),
  ]);
  // 숫자로 읽을 수 없는 옛 금액(「미정」 등)은 0이 아니라 적힌 글자 그대로
  const pay = storedAmount(p.pay_money);
  const a = savedAmounts({ rules: st.taxRules, tax: p.tax, payMoney: p.pay_money, fixed, sumExec: execSum(lines), linked: linkedExecSum(p, lines) });
  return {
    files,
    facts: {
      num, company: p.com_name ?? "", project: project.project_name ?? "", supply: a.known.supply ? won(a.supply) : UNKNOWN, tax: taxNameOf(p.tax), taxAmount: a.known.tax ? a.taxAmount || "0" : UNKNOWN, pay: pay === null ? (p.pay_money ?? "").trim() || UNKNOWN : won(pay),
      bank: acc.bank, account: acc.account || (p.pay_account ?? ""), holder: acc.holder, remark: p.remark ?? "",
    },
  };
}

/** 이 프로젝트에서 내가 볼 수 있는 페이먼트의 증빙 전부(한 번에 받기) */
export async function projectFiles(me: Member, project: Project): Promise<{ pay: number; company: string; key: string | null; name: string; bytes: number; crc32: number; kind: string; gone: boolean }[]> {
  if (!canSeeProject(me, project)) return [];
  const pays = await paymentsForProject(project.pro_num);
  const seen = await visiblePaymentNums(me, pays);
  const list = pays.filter((p) => seen.has(Number(p.num)));
  if (!list.length) return [];
  const company = new Map(list.map((p) => [Number(p.num), p.com_name ?? ""]));
  return (await rows<FileRow>(`${SELECT} WHERE L.pay_num IN (${inList(list.map((p) => p.num))}) ORDER BY L.pay_num, F.id`, list.map((p) => p.num))).map((f) => ({
    pay: Number(f.pay_num), company: company.get(Number(f.pay_num)) ?? "", key: f.obj_key, name: f.name, bytes: Number(f.bytes), crc32: Number(f.crc32), kind: f.kind, gone: !!f.purged_at,
  }));
}

/** 저장 전 파일을 둘 수 있는 항목인가: 항목이 모두 있고 아직 페이먼트가 없다 */
async function linesOpen(t: { pro: number; lines: number[] }, found: { num: number }[], db?: Db) {
  if (found.length !== t.lines.length) throw new FormError(NO_LINES);
  if (await anyPaymentFor(t.pro, t.lines, db)) throw new FormError("그사이 이 항목의 페이먼트가 만들어졌습니다. 그 페이먼트를 열어 첨부해 주세요.");
}

/** 올릴 수 있는가. 본문을 받기 전에 먼저 본다(권한 없는 사람이 큰 파일을 보내 서버를 붙잡지 못하게) */
export async function checkTarget(me: Member, t: Target): Promise<{ proNum: number; title: string }> {
  if ("pay" in t) {
    const { p, project } = await visiblePayment(me, t.pay);
    if (!canWritePayment(me, p)) throw new FormError(NOT_YOURS);
    return { proNum: p.pro_num, title: `P.NO ${p.num} · ${p.com_name ?? ""} · ${project.project_name ?? ""}` };
  }
  const project = t.pro > 0 ? await getProject(t.pro) : undefined;
  if (!project || !canSeeProject(me, project) || !t.lines.length) throw new FormError(NO_LINES);
  await linesOpen(t, await getLines(t.pro, t.lines));
  return { proNum: t.pro, title: project.project_name ?? "" };
}

const listOf = (me: Member, t: Target, db?: Db) => ("pay" in t ? filesOfPayment(t.pay, db) : filesOfDraft(me, t.pro, t.lines, db));

/** 파일 하나를 올린다. 돌려주는 값 = 지금 붙어 있는 파일 전부 */
export async function addFile(me: Member, t: Target, raw: { name: string; kind: FileKind; data: Uint8Array }): Promise<FileView[]> {
  const { proNum, title } = await checkTarget(me, t);
  const { data } = raw;
  if (!data.length) throw new FormError("빈 파일은 첨부할 수 없습니다.");
  if (data.length > MAX_FILE_BYTES) throw new FormError(TOO_BIG);
  const mime = sniffMime(data);
  if (!mime) throw new FormError(isHeic(data) ? HEIC_TYPE : BAD_TYPE);
  if ((await listOf(me, t)).length >= maxFiles("pay" in t)) throw new FormError(tooMany("pay" in t));
  const name = cleanFileName(raw.name, mime);
  const now = nowKst();
  const key = `pay/${kstYear()}/${randomUUID()}`;
  // 줄을 먼저 적고 내용을 둔다: 중간에 끊겨도 줄이 남아 정리(pruneFiles)가 내용까지 지운다. 붙이기는 내용이 다 저장된 뒤에만 한다
  const id = (await exec(
    `INSERT INTO app_file (obj_key, name, mime, bytes, crc32, kind, by_id, by_name, uploaded_at, unlinked_at) VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [key, name, mime, data.length, crc32(data), raw.kind, me.neo_id, me.neo_name ?? "", now, now],
  )).insertId;
  let late = false;
  const list = await (async () => {
    await putFile(key, data, mime);
    // 큰 파일은 올리는 데 오래 걸린다. 그사이 전환·되살리기가 시작됐으면 붙이지 않는다
    const blocked = await savesBlocked();
    if (blocked) throw new FormError(blocked);
    if (!("pay" in t))
      return tx(async (c) => {
        // 페이먼트 저장(savePayment)과 같은 항목을 같은 차례로 잠근다: 저장이 먼저면 여기서 알리고, 여기가 먼저면 저장이 이 파일까지 붙인다.
        // 여러 기기에서 함께 올릴 때 개수도 차례로 센다
        await linesOpen(t, await lockLines(t.pro, t.lines, c), c);
        await exec("UPDATE app_file SET draft_key = ? WHERE id = ?", [draftKey(t.pro, t.lines), id], c);
        const mine = await filesOfDraft(me, t.pro, t.lines, c);
        if (mine.length > MAX_DRAFT_FILES) throw new FormError(tooMany(false));
        return mine;
      }, undefined, PAYMENT_LOCK_TX);
    return tx(async (c) => {
      const p = await lockPayment(t.pay, c);
      if (!p) throw new FormError(NO_PAY);
      if (!canWritePayment(me, p)) throw new FormError(NOT_YOURS);
      late = !paymentEditable(p);
      if ((await filesOfPayment(t.pay, c)).length >= MAX_FILES) throw new FormError(tooMany(true));
      await exec("INSERT INTO app_payment_file (pay_num, file_id, late) VALUES (?,?,?)", [t.pay, id, late ? 1 : 0], c);
      await exec("UPDATE app_file SET unlinked_at = NULL WHERE id = ?", [id], c);
      return filesOfPayment(t.pay, c);
    }, undefined, PAYMENT_LOCK_TX);
  })().catch(async (e) => {
    // 붙지 못한 파일은 바로 치운다. 이것도 실패하면 정리(pruneFiles)가 나중에 지운다
    await closeLoose(id).then(() => wipe(id)).catch((x) => logError("files", "붙지 못한 첨부를 치우지 못함", x));
    throw e;
  });
  if ("pay" in t) await audit(me, { kind: "payment", action: "수정", num: t.pay, pro: proNum, title, note: `증빙 추가${late ? "(승인 뒤)" : ""}: ${raw.kind} ${name}` });
  return list;
}

const fileRow = (id: number, db?: Db, lock = false) => one<FileRow>(`${SELECT} WHERE F.id = ?${lock ? " FOR UPDATE" : ""}`, [id], db);

/** 파일을 열 수 있는가. 내용은 fileStore 로 따로 연다 */
export async function visibleFile(me: Member, id: number): Promise<FileRow & { obj_key: string }> {
  const f = id > 0 ? await fileRow(id) : undefined;
  if (!f) throw new FormError(NO_FILE);
  if (f.pay_num) await visiblePayment(me, Number(f.pay_num));
  else if (!f.draft_key || !sameId(f.by_id, me.neo_id)) throw new FormError(NO_FILE);
  if (f.purged_at || !f.obj_key) throw new FormError(`보관 기간(${FILE_KEEP_YEARS}년)이 지나 내용을 지운 파일입니다.`);
  return { ...f, obj_key: f.obj_key };
}

/** 제외하거나 종류를 바꾼다. 승인이 나지 않은 페이먼트와 저장 전 파일만 */
async function change(me: Member, id: number, note: (f: FileRow) => string, fn: (f: FileRow, c: Db) => Promise<void>): Promise<FileView[]> {
  const seen = await visibleFile(me, id);
  if (!seen.pay_num) {
    return tx(async (c) => {
      const f = await fileRow(id, c, true);
      if (!f || f.pay_num || f.draft_key !== seen.draft_key) throw new FormError("그사이 페이먼트가 저장되었습니다. 화면을 새로 불러와 주세요.");
      await fn(f, c);
      return (await rows<FileRow>(`${SELECT} WHERE F.draft_key = ? AND F.by_id = ? AND L.file_id IS NULL ORDER BY F.id`, [seen.draft_key, me.neo_id], c)).map(viewOf);
    }, undefined, PAYMENT_LOCK_TX);
  }
  const pay = Number(seen.pay_num);
  const { proNum, title } = await checkTarget(me, { pay });
  const list = await tx(async (c) => {
    const p = await lockPayment(pay, c);
    if (!p) throw new FormError(NO_PAY);
    if (!canWritePayment(me, p)) throw new FormError(NOT_YOURS);
    if (!paymentEditable(p)) throw new FormError(LOCKED);
    const f = await fileRow(id, c, true);
    if (!f || Number(f.pay_num) !== pay) throw new FormError(NO_FILE);
    await fn(f, c);
    return filesOfPayment(pay, c);
  }, undefined, PAYMENT_LOCK_TX);
  await audit(me, { kind: "payment", action: "수정", num: pay, pro: proNum, title, note: note(seen) });
  return list;
}
export const takeOffFile = (me: Member, id: number) =>
  change(me, id, (f) => `증빙 제외: ${f.kind} ${f.name}`, async (f, c) => {
    await exec("DELETE FROM app_payment_file WHERE file_id = ?", [f.id], c);
    await exec("UPDATE app_file SET unlinked_at = ?, draft_key = NULL WHERE id = ?", [nowKst(), f.id], c);
  });
export const setFileKind = (me: Member, id: number, kind: FileKind) =>
  change(me, id, (f) => `증빙 종류: ${f.name} ${f.kind} → ${kind}`, async (f, c) => {
    await exec("UPDATE app_file SET kind = ? WHERE id = ?", [kind, f.id], c);
  });

/** 새 페이먼트를 저장할 때(savePayment 의 alsoSave) 내가 올려 둔 파일을 붙인다 */
export async function attachDrafts(me: Member, pro: number, lines: number[], payNum: number, c: Db): Promise<number> {
  const list = await rows<{ id: number }>("SELECT id FROM app_file WHERE draft_key = ? AND by_id = ? AND purged_at IS NULL ORDER BY id FOR UPDATE", [draftKey(pro, lines), me.neo_id], c);
  if (!list.length) return 0;
  const ids = list.map((x) => x.id);
  await exec(`INSERT INTO app_payment_file (pay_num, file_id) VALUES ${ids.map(() => "(?,?)").join(",")}`, ids.flatMap((id) => [payNum, id]), c);
  await exec(`UPDATE app_file SET draft_key = NULL, unlinked_at = NULL WHERE id IN (${inList(ids)})`, ids, c);
  return ids.length;
}

/* ───── 지우기 ───── */

/**
 * 지우는 차례는 늘 둘이다: ① 줄에 「열 수 없음」(purged_at)을 적는다 ② DB 연결을 놓은 뒤 내용을 지운다.
 * ①이 먼저라 지워진 증빙을 있는 것으로 보고 승인하는 틈이 없고(결재 지문에 purged_at 이 들어간다), 보관 공간이 느려도 연결을 붙잡지 않는다.
 * ②가 실패하면 purged_at 을 지금으로 미뤄 맨 뒤에 다시 세운다: 못 지우는 파일 하나가 다른 파일을 막지 않는다.
 */
const LOOSE = "NOT EXISTS (SELECT 1 FROM app_payment_file L WHERE L.file_id = F.id)";

/** ① 붙어 있지 않은 파일. before 를 주면 그때보다 먼저 떨어진 것만 */
const closeLoose = (id: number, before?: string) =>
  tx(async (c) => {
    const f = await one(`SELECT id FROM app_file WHERE id = ?${before ? " AND unlinked_at <= ?" : ""} FOR UPDATE`, before ? [id, before] : [id], c);
    if (!f || (await one("SELECT 1 FROM app_payment_file WHERE file_id = ?", [id], c))) return;
    await exec("UPDATE app_file SET purged_at = COALESCE(purged_at, ?), draft_key = NULL WHERE id = ?", [nowKst(), id], c);
  }, undefined, PAYMENT_LOCK_TX);

/** ① 보관 기간이 지난 파일. 승인과 겹치지 않게 그 페이먼트를 먼저 잠근다 */
const closeOld = (id: number, pay: number | null) =>
  tx(async (c) => {
    if (pay) await lockPayment(pay, c);
    await exec("UPDATE app_file SET purged_at = ? WHERE id = ? AND purged_at IS NULL", [nowKst(), id], c);
  }, undefined, PAYMENT_LOCK_TX);

/** ② 내용을 지운다. 붙어 있지 않으면 줄도 지우고, 붙어 있으면 이름은 남긴다. 돌려주는 값 = 지웠는가 */
async function wipe(id: number): Promise<boolean> {
  const f = await one<{ obj_key: string | null }>("SELECT obj_key FROM app_file WHERE id = ? AND purged_at IS NOT NULL", [id]);
  if (!f) return false;
  try {
    if (f.obj_key) await removeFile(f.obj_key);
  } catch (e) {
    await exec("UPDATE app_file SET purged_at = ? WHERE id = ?", [nowKst(), id]);
    logError("files", "첨부 파일 내용을 지우지 못함(다음에 다시 함)", e);
    return false;
  }
  await exec(`DELETE F FROM app_file F WHERE F.id = ? AND ${LOOSE}`, [id]);
  await exec("UPDATE app_file SET obj_key = NULL WHERE id = ?", [id]);
  return true;
}

/** 한 번에 지우는 수 */
const PRUNE_AT_ONCE = 5;
/**
 * 지난 파일을 치운다(로그인 응답을 보낸 뒤 pruneSoon 으로 부른다). 돌려주는 값 = 지운 수.
 *   - 페이먼트가 지워져(직접 삭제·예전 인트라넷 자료 가져오기·전환) 떨어진 파일은 떨어진 때를 적어 두고, 그때부터 UNLINKED_KEEP_DAYS 일 뒤에 지운다.
 *   - 올린 지 FILE_KEEP_YEARS 년이 지난 파일은 내용만 지운다. 이름은 페이먼트에 남아 「무엇이 있었는지」는 알 수 있다.
 */
export async function pruneFiles(): Promise<number> {
  if (await savesBlocked()) return 0; // 전환·DB 되살리기 중에는 연결이 잠시 비어 보인다
  const now = nowKst();
  const lost = (await rows<{ id: number }>(`SELECT F.id FROM app_file F WHERE F.unlinked_at IS NULL AND ${LOOSE} LIMIT 500`)).map((r) => r.id);
  if (lost.length) await exec(`UPDATE app_file SET unlinked_at = ? WHERE unlinked_at IS NULL AND id IN (${inList(lost)})`, [now, ...lost]);
  const before = (await one<{ d: string }>(`SELECT DATE_FORMAT(DATE_SUB(?, INTERVAL ${UNLINKED_KEEP_DAYS} DAY), '%Y-%m-%d %H:%i:%s') d`, [now]))!.d;
  const go = new Set<number>();
  // 앞서 내용까지 지우지 못한 것, 오래 미룬 것부터
  for (const { id } of await rows<{ id: number }>(`SELECT id FROM app_file WHERE purged_at IS NOT NULL AND obj_key IS NOT NULL ORDER BY purged_at LIMIT ${PRUNE_AT_ONCE}`)) go.add(id);
  for (const { id } of await rows<{ id: number }>(
    `SELECT F.id FROM app_file F WHERE F.unlinked_at <= ? AND (F.purged_at IS NULL OR F.obj_key IS NULL) AND ${LOOSE} ORDER BY F.unlinked_at LIMIT ${PRUNE_AT_ONCE}`, [before])) {
    await closeLoose(id, before);
    go.add(id);
  }
  for (const f of await rows<{ id: number; pay_num: number | null }>(
    `SELECT F.id, L.pay_num FROM app_file F LEFT JOIN app_payment_file L ON L.file_id = F.id
     WHERE F.purged_at IS NULL AND F.uploaded_at <= DATE_SUB(?, INTERVAL ${FILE_KEEP_YEARS} YEAR) ORDER BY F.uploaded_at LIMIT ${PRUNE_AT_ONCE}`, [now])) {
    await closeOld(f.id, f.pay_num);
    go.add(f.id);
  }
  let n = 0;
  for (const id of go) if (await wipe(id)) n++;
  return n;
}

let pruning = false;
/** 응답과 따로 치운다. 이 서버에서 이미 치우는 중이면 넘긴다(여러 명이 함께 로그인해도 한 번에 하나) */
export async function pruneSoon(): Promise<void> {
  if (pruning) return;
  pruning = true;
  await pruneFiles().catch((e) => logError("files", "지난 첨부 파일을 지우지 못함", e)).finally(() => { pruning = false; });
}
