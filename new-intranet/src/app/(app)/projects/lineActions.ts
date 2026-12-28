"use server";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { projectFor } from "@/lib/guards";
import { all, checkLen, FormError, idOf, INT_MAX, intOf, num, rowName, safePath, str, withMsg } from "@/lib/form";
import { firstTime, holdOnce, reply, run, sameVer, verOf, type Reply } from "@/lib/action";
import { tx, type Db } from "@/lib/db";
import { adjustPicked, adjustReasonProblem, adjustStatusOf, canAddLine, countInput, isCardLine, lineAmounts, LINE_STATUS, lineEditable, lineStateOf, NEW_LINE_MAX, projectLocked, type LinePay } from "@/lib/rules";
import { isMgmt } from "@/lib/roles";
import { getCardUse } from "@/lib/repo/cards";
import { deleteLine, getLine, insertLine, LINE_VER, updateLine, updateLineCells, type Line, type LineInput, type LockedLine } from "@/lib/repo/lines";
import { linePayments, paymentForLine } from "@/lib/repo/payments";
import { CompanyMoved, fixLineCompany, lockLineForEdit, lockLinesForEdit } from "@/lib/repo/lineLock";
import { lockOpenProject, reopenLeaderReview, REOPEN_NOTE } from "@/lib/repo/projects";
import { CATE1_ETC, CATE2_NONE, isFreeCate2 } from "@/lib/cateRules";
import { cateChoiceNote, findCate2ByName } from "@/lib/repo/masters";
import { audit } from "@/lib/audit";
import { afterSave } from "@/lib/afterSave";
import { claimItem } from "@/lib/repo/itemOnce";
import { MAX_LINE } from "@/lib/money";
import { itemTouched, rowVals, type Vals } from "@/lib/lineMerge";

const lineTitle = (l: Pick<Line, "cate1_name" | "cate2_name" | "quo_company"> | undefined) =>
  [l?.cate1_name, l?.cate2_name, l?.quo_company].map((x) => (x ?? "").trim()).filter(Boolean).join(" / ") || "견적 항목";

/** 한 줄 금액의 위 끝: 100억 원 미만 (자릿수를 잘못 적은 값이 그대로 저장되지 않게. 지금까지 가장 큰 줄은 1억 원 안쪽) */
const MAX_AMOUNT = MAX_LINE;

/** 한 줄의 숫자·글자 검사. where 는 여러 줄 입력에서 "3번째 줄: " 같은 머리말 */
function amounts(raw: { price: unknown; qty: unknown; days: unknown; execute?: unknown }, where = "") {
  // 단가·실행가는 마이너스를 받는다(옛 자료에도 있다). 실행가가 마이너스인 줄은 조정 줄(지급 없음). 수량·일수는 0 이상
  const price = intOf(raw.price, `${where}단가`, { min: -MAX_AMOUNT, max: MAX_AMOUNT });
  // 수량·일수를 비우면 1로 본다 (미리보기와 같은 규칙 rules.countInput)
  const qty = intOf(countInput(raw.qty), `${where}수량`, { max: INT_MAX });
  const days = intOf(countInput(raw.days), `${where}일수`, { max: INT_MAX });
  const execute = intOf(raw.execute ?? 0, `${where}실행가`, { min: -MAX_AMOUNT, max: MAX_AMOUNT });
  const { expect } = lineAmounts({ price, qty, days });
  if (!Number.isSafeInteger(expect) || Math.abs(expect) > MAX_AMOUNT)
    throw new FormError(`${where}단가 × 수량 × 일수가 너무 큽니다. 한 항목은 ${MAX_AMOUNT.toLocaleString("ko-KR")}원까지 적을 수 있습니다. 숫자를 확인해 주세요.`);
  return { price, qty, days, execute };
}

function lineOf(
  raw: { cate1: unknown; cate2: unknown; cate1_text: string; cate2_text: string; price: unknown; qty: unknown; days: unknown; execute?: unknown; company?: string; remark: string; adjust?: unknown },
  where = "",
): LineInput {
  const cate1 = idOf(raw.cate1);
  if (!cate1) throw new FormError(`${where}대분류를 골라 주세요.`);
  const cate1_text = checkLen(raw.cate1_text.trim(), 45, `${where}대분류 이름`);
  if (cate1 === CATE1_ETC && !cate1_text) throw new FormError(`${where}대분류 '기타'는 대분류 이름을 직접 적어 주세요.`);
  const a = amounts(raw, where);
  const remark = checkLen(raw.remark.trim(), 500, `${where}비고`);
  const adjust = picked(raw.adjust);
  const why = adjustReasonProblem(adjustStatusOf(adjust, a.execute) === LINE_STATUS.adjust, remark, where);
  if (why) throw new FormError(why);
  return {
    cate1,
    cate2: idOf(raw.cate2),
    cate1_text,
    cate2_text: checkLen(raw.cate2_text.trim(), 500, `${where}소분류 이름`),
    ...a,
    company: checkLen((raw.company ?? "").trim(), 500, `${where}업체`),
    remark,
    adjust,
  };
}

/** 화면의 「조정」 칸 값 (숨은 칸 "Y"/"") */
const picked = (v: unknown) => String(v ?? "").trim() === "Y";

/** 사전 견적 줄 등록 (옛 quotation_ok): 실행가·업체 없이 견적가만. 표에 적은 여러 줄을 한 번에 등록한다. */
export async function addQuoteLines(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const p = await projectFor(me, num(fd, "pro_num"));
    const back = `/projects/${p.pro_num}/quotation`;
    if (projectLocked(p)) throw new FormError("관리팀·대표 승인이 끝난 프로젝트는 견적을 바꿀 수 없습니다.");
    const c1 = all(fd, "cate1"), c2 = all(fd, "cate2"), t1 = all(fd, "cate1_text"), t2 = all(fd, "cate2_text");
    const price = all(fd, "price"), qty = all(fd, "qty"), days = all(fd, "days"), remark = all(fd, "remark");
    if (c1.length > NEW_LINE_MAX) throw new FormError(`견적 항목은 한 번에 ${NEW_LINE_MAX}개까지 등록할 수 있습니다.`);
    const list: LineInput[] = [];
    c1.forEach((c, i) => {
      // 아무것도 적지 않은 줄은 건너뛴다. 수량·일수만 적었어도(기본값 1이 아니면) 적은 것이다: 말없이 빼지 않고 빠진 칸을 알린다
      const touched = idOf(c) || (price[i] ?? "") || (remark[i] ?? "") || (t1[i] ?? "") || (t2[i] ?? "") || [qty[i], days[i]].some((x) => String(countInput(x)).trim() !== "1");
      if (!touched) return;
      const where = c1.length > 1 ? `${rowName(i)} 항목: ` : "";
      if (!(price[i] ?? "")) throw new FormError(`${where}단가를 적어 주세요.`);
      list.push(lineOf({ cate1: c, cate2: c2[i], cate1_text: t1[i] ?? "", cate2_text: t2[i] ?? "", price: price[i], qty: qty[i], days: days[i], remark: remark[i] ?? "" }, where));
    });
    if (!list.length) throw new FormError("등록할 항목이 없습니다. 대분류와 단가를 적어 주세요.");
    // 없어졌거나 짝이 안 맞거나 사용 중지한 분류는 새 줄에 고를 수 없다 (화면을 열어 둔 사이 바뀐 경우·손으로 만든 전송)
    for (const [i, v] of list.entries()) {
      const note = await cateChoiceNote(v.cate1, v.cate2);
      if (note) throw new FormError(`${list.length > 1 ? `${rowName(i)} 항목: ` : ""}${note}`);
    }
    if (!(await firstTime(fd))) redirect(withMsg(back, "이미 등록되었습니다. 저장이 두 번 전송되어 한 번만 등록했습니다."));
    const { made, reopened } = await tx(async (c) => {
      await lockOpenProject(p.pro_num, c);
      const out: Line[] = [];
      for (const v of list) out.push((await getLine(await insertLine(p.pro_num, v, me.neo_id, c), c))!);
      return { made: out, reopened: await reopenLeaderReview(p.pro_num, me, "견적 항목 추가", c) };
    });
    for (const neo of made) await audit(me, { kind: "line", action: "추가", num: neo.num, pro: p.pro_num, title: lineTitle(neo), after: neo, note: "사전견적 항목" });
    redirect(withMsg(back, `견적 항목 ${list.length}건을 등록했습니다.${reopened ? REOPEN_NOTE : ""}`));
  }, "/projects");
}

/** 지급요청서에 묶인 줄을 고쳤을 때 붙이는 안내 */
async function boundNote(proNum: number, nums: number[]): Promise<string> {
  const hit = new Set<number>();
  await afterSave("묶인 페이먼트 안내 만들기", async () => {
    for (const n of nums) {
      const pay = await paymentForLine(proNum, n);
      if (pay) hit.add(pay.num);
    }
  }, undefined);
  if (!hit.size) return "";
  return ` 이 항목이 묶인 페이먼트(P.NO ${[...hit].join(", ")})를 열면 금액 칸이 새 실행가로 다시 채워집니다. 확인하고 저장(승인요청)해야 요청 금액이 바뀝니다.`;
}


/** 새 줄 하나에 적은 값 (페이먼트 표 안의 새 줄). 소분류는 한 칸: 그 대분류의 소분류 이름과 같으면 그 소분류, 아니면 직접 적은 이름 */
type RawNew = { cate1: unknown; cate1_text: unknown; cate2_text: unknown; price: unknown; qty: unknown; days: unknown; execute: unknown; company: unknown; remark: unknown; adjust: unknown };
const txt = (v: unknown) => String(v ?? "").trim();
const newVals = (r: RawNew): Vals => ({ c1: idOf(r.cate1), t1: txt(r.cate1_text), t2: txt(r.cate2_text), price: txt(r.price), qty: txt(r.qty), days: txt(r.days), exe: txt(r.execute), company: txt(r.company), remark: txt(r.remark), adj: picked(r.adjust) });

async function readNew(raw: RawNew, where: string): Promise<LineInput> {
  const cate1 = idOf(raw.cate1);
  if (!cate1) throw new FormError(`${where}대분류를 골라 주세요.`);
  // 없어졌거나 사용 중지한 대분류는 새 줄에 고를 수 없다 (소분류는 아래에서 이름으로 찾는다)
  const stop1 = await cateChoiceNote(cate1, CATE2_NONE);
  if (stop1) throw new FormError(`${where}${stop1}`);
  if (!txt(raw.price)) throw new FormError(`${where}단가를 적어 주세요.`);
  const t2 = txt(raw.cate2_text);
  const etc1 = cate1 === CATE1_ETC;
  const { hit, note } = etc1 ? { hit: undefined, note: "" } : await findCate2ByName(cate1, t2);
  if (note) throw new FormError(`${where}${note}`);
  return lineOf({
    cate1, cate2: hit ? hit.NUM : CATE2_NONE, cate1_text: txt(raw.cate1_text), cate2_text: hit ? "" : t2,
    price: raw.price, qty: raw.qty, days: raw.days, execute: txt(raw.execute) || "0", company: txt(raw.company), remark: txt(raw.remark), adjust: raw.adjust,
  }, where);
}

/** made: 등록한 트랜잭션 안에서 읽은 항목. 커밋 뒤에 읽으면 그사이 다른 사람이 고친 것까지 등록한 사람의 기록이 된다 */
async function auditNew(me: Awaited<ReturnType<typeof requireUser>>, made: Line[], locked = false) {
  for (const l of made) {
    await audit(me, { kind: "line", action: "추가", num: l.num, pro: l.pro_num, title: lineTitle(l), after: l, ...(locked ? { note: "승인이 끝난 프로젝트에 관리팀이 조정 항목 추가" } : {}) });
  }
}

/** 새 줄이 조정 줄로 저장되는가 (고른 「조정」 또는 마이너스 실행가) */
const isAdjustInput = (v: LineInput) => adjustStatusOf(!!v.adjust, Number(v.execute ?? 0)) === LINE_STATUS.adjust;
const LOCKED_ADD = "관리팀·대표 승인이 끝난 프로젝트에는 항목을 더할 수 없습니다. 이미 끝난 지급을 바로잡는 조정 항목은 관리팀이 넣을 수 있습니다.";

/**
 * 페이먼트 표 안의 새 줄 하나를 바로 등록한다 (옛 payment_ok. 등록된 줄들이 있는 표에서 「줄 추가」).
 * 화면을 옮기지 않고 답만 돌려주므로 다른 줄에 적던 내용이 남는다. 줄 수정은 saveLineRow·saveLinesBulk (옛 payment_modi)
 * once: 이 항목의 표. 「일괄 저장」도 같은 표를 보낸다(repo/itemOnce.ts)
 */
export async function addLineRow(input: { pro_num: number; once: string } & Record<keyof RawNew, string>): Promise<Reply> {
  const s = (k: keyof RawNew) => String(input?.[k] ?? "");
  const raw = { cate1: s("cate1"), cate1_text: s("cate1_text"), cate2_text: s("cate2_text"), price: s("price"), qty: s("qty"), days: s("days"), execute: s("execute"), company: s("company"), remark: s("remark"), adjust: s("adjust") };
  return reply(Object.values(raw), async () => {
    const me = await requireUser();
    const p = await projectFor(me, idOf(input?.pro_num));
    const v = await readNew(raw, "");
    const locked = projectLocked(p);
    if (!canAddLine(me, p, isAdjustInput(v))) throw new FormError(LOCKED_ADD);
    await holdOnce(input?.once);
    const { made, reopened } = await tx(async (c) => {
      await lockOpenProject(p.pro_num, c, locked);
      const id = await insertLine(p.pro_num, v, me.neo_id, c);
      return { made: (await getLine(id, c))!, reopened: await reopenLeaderReview(p.pro_num, me, "견적 항목 추가", c) };
    });
    await auditNew(me, [made], locked);
    return { ok: true, msg: "등록했습니다." + (reopened ? REOPEN_NOTE : "") };
  });
}

type Cells = { price: number; qty: number; days: number; execute: number; company: string; remark: string; adjust: boolean };
type RawCells = { cate1: unknown; cate1_text: unknown; cate2_text: unknown; price: unknown; qty: unknown; days: unknown; execute: unknown; company: unknown; remark: unknown; adjust?: unknown };
/** 표의 한 줄에서 바뀐 것. cat 이 있으면 분류까지 바뀐 줄 */
type Change = { line: Line; v: Cells; cat?: { cate1: number; cate2: number; cate1_text: string; cate2_text: string } };

const whereOf = (line: Line) => `${line.cate1_name ?? ""} ${line.cate2_name ?? ""} 항목: `.replace(/^\s+/, "");

/**
 * 표에서 고른 분류를 읽는다. 화면에서 건드리지 않았으면 null (옛 줄은 저장된 분류 이름이 지금 분류표와 다른 것이 있어 그대로 둔다).
 * 소분류는 한 칸에 적는다: 그 대분류의 소분류 이름과 같으면 그 소분류, 아니면 직접 적은 이름이다.
 */
async function readCate(line: Line, raw: RawCells, where: string): Promise<Change["cat"] | null> {
  if (raw.cate1 === undefined || raw.cate1 === null) return null; // 분류 칸이 없는 옛 화면에서 온 전송
  const cate1 = idOf(raw.cate1);
  const t1 = String(raw.cate1_text ?? "").trim();
  const t2 = String(raw.cate2_text ?? "").trim();
  const etc1 = cate1 === CATE1_ETC;
  const same = cate1 === Number(line.cate1_num ?? 0) && (!etc1 || t1 === (line.cate1_name ?? "").trim()) && t2 === (line.cate2_name ?? "").trim();
  if (same) return null;
  if (!cate1) throw new FormError(`${where}대분류를 골라 주세요.`);
  // 없어졌거나 사용 중지한 대분류로는 바꿀 수 없다. 이 줄에 이미 적혀 있던 분류는 그대로 둘 수 있다
  const keep = { cate1: line.cate1_num, cate2: line.cate2_num };
  const stop1 = await cateChoiceNote(cate1, CATE2_NONE, keep);
  if (stop1) throw new FormError(`${where}${stop1}`);
  if (etc1 && !t1) throw new FormError(`${where}대분류 '기타'는 대분류 이름을 직접 적어 주세요.`);
  checkLen(t1, 45, `${where}대분류 이름`);
  checkLen(t2, 500, `${where}소분류 이름`);
  if (etc1) return { cate1, cate2: CATE2_NONE, cate1_text: t1, cate2_text: t2 };
  const { hit, note } = await findCate2ByName(cate1, t2, keep);
  if (note) throw new FormError(`${where}${note}`);
  if (hit) return { cate1, cate2: hit.NUM, cate1_text: "", cate2_text: "" };
  // 직접 적은 소분류: 원래 '기타'(107)로 적혀 있던 줄은 그 번호를 그대로 둔다
  const cur2 = Number(line.cate2_num ?? 0);
  return { cate1, cate2: cate1 === Number(line.cate1_num ?? 0) && isFreeCate2(cur2) && cur2 ? cur2 : CATE2_NONE, cate1_text: "", cate2_text: t2 };
}

/**
 * 표의 한 줄에 적은 값을 검사해 읽는다. DB 내용과 같으면 null (저장할 것이 없다).
 * pay: 이 줄을 담은 페이먼트(없으면 null). 묶였는지는 줄 상태 칸이 아니라 페이먼트로 본다(lineStateOf: 상태가 '페이먼트등록'으로 남은 옛 묶인 줄이 있다)
 */
async function readRow(line: Line, raw: RawCells, pay: LinePay | null): Promise<Change | null> {
  const where = whereOf(line);
  const a = amounts(raw, where);
  const state = lineStateOf(line, pay);
  const open = !isCardLine(line) && state === LINE_STATUS.registered;
  const wasAdjust = !isCardLine(line) && state === LINE_STATUS.adjust;
  // 「조정」 칸이 없는 옛 화면에서 온 전송은 지금 상태를 그대로 둔다
  const pick = raw.adjust === undefined || raw.adjust === null ? adjustPicked(line) : picked(raw.adjust);
  const v = {
    ...a,
    company: checkLen(String(raw.company ?? ""), 500, `${where}업체`),
    remark: checkLen(String(raw.remark ?? ""), 500, `${where}비고`),
    adjust: pick,
  };
  const cat = await readCate(line, raw, where);
  const nowAdjust = adjustStatusOf(pick, a.execute) === LINE_STATUS.adjust;
  const same =
    v.price === Number(line.quo_price ?? 0) && v.qty === Number(line.quo_soo ?? 0) && v.days === Number(line.quo_day ?? 0) &&
    v.execute === Number(line.quo_execute ?? 0) && v.company.trim() === (line.quo_company ?? "").trim() && v.remark.trim() === (line.quo_remark ?? "").trim() &&
    // 묶인 줄은 조정 줄이 될 수 없으므로(아래) 조정 여부는 아직 페이먼트로 올리지 않은 줄에서만 견준다
    (!(open || wasAdjust) || nowAdjust === wasAdjust);
  if (same && !cat) return null;
  // 페이먼트(임시저장·반려)에 묶인 줄은 조정 줄로 바꿀 수 없다: 지급 없는 줄이 지급 요청에 묶여 남는다. 실행가가 이미 마이너스였던 옛 줄은 그대로 둔다
  if (!open && !wasAdjust && (pick || (a.execute < 0 && Number(line.quo_execute ?? 0) >= 0)))
    throw new FormError(`${where}페이먼트에 묶인 항목은 조정 항목으로 바꾸거나 실행가를 마이너스로 바꿀 수 없습니다. 페이먼트를 먼저 지운 뒤 고쳐 주세요.`);
  // 조정 줄은 사유(비고)가 있어야 한다. 사유 없는 옛 마이너스 줄은 고쳐 저장할 때부터 요구한다 (2026-12-17 사용자 결정)
  const why = adjustReasonProblem(nowAdjust && (open || wasAdjust), v.remark, where);
  if (why) throw new FormError(why);
  return { line, v, ...(cat ? { cat } : {}) };
}

/** 바뀐 줄을 저장한다. 분류를 건드리지 않은 줄은 분류 칸을 그대로 둔다 */
async function writeRow(ch: Change, locked: LockedLine, writer: string, db: Db) {
  if (ch.cat) await updateLine(locked, { ...ch.cat, ...ch.v }, writer, db);
  else await updateLineCells(locked, ch.v, writer, db);
}

/** 표에서 바로 고친 여러 줄을 한 번에 저장한다. 바뀐 줄만 저장한다. */
export async function saveLinesBulk(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const p = await projectFor(me, num(fd, "pro_num"));
    const back = safePath(str(fd, "back", 1000), `/projects/${p.pro_num}/lines`);
    const nums = all(fd, "l_num").map(idOf);
    const ver = all(fd, "l_ver"), price = all(fd, "l_price"), qty = all(fd, "l_qty"), days = all(fd, "l_days");
    const exe = all(fd, "l_execute"), company = all(fd, "l_company"), remark = all(fd, "l_remark");
    const c1 = all(fd, "l_cate1"), t1 = all(fd, "l_cate1_text"), t2 = all(fd, "l_cate2_text"), adj = all(fd, "l_adjust");
    // 줄마다 분류 칸이 정확히 하나씩 왔을 때만 분류를 읽는다 (어긋나면 다른 줄의 분류가 바뀐다)
    const withCate = c1.length === nums.length && t1.length === nums.length && t2.length === nums.length;
    // 「조정」 칸도 줄마다 하나씩 왔을 때만 읽는다 (어긋나면 다른 줄이 조정 줄이 된다)
    const withAdjust = adj.length === nums.length;
    const changes: Change[] = [];
    const payOf = await linePayments(p.pro_num);
    for (let i = 0; i < nums.length; i++) {
      const line = nums[i] ? await getLine(nums[i]) : undefined;
      if (!line || line.pro_num !== p.pro_num) throw new FormError("그사이 지워진 항목이 있습니다. 화면을 새로 불러온 뒤 다시 저장해 주세요.");
      const where = whereOf(line);
      const ch = await readRow(line, {
        cate1: withCate ? c1[i] : undefined, cate1_text: t1[i], cate2_text: t2[i],
        price: price[i], qty: qty[i], days: days[i], execute: exe[i], company: company[i] ?? "", remark: remark[i] ?? "",
        adjust: withAdjust ? adj[i] : undefined,
      }, payOf.get(line.num) ?? null);
      if (!ch) continue;
      if (!lineEditable(line, p, payOf.get(line.num) ?? null)) throw new FormError(`${where}그사이 페이먼트 결재가 진행되어 고칠 수 없습니다. 화면을 새로 불러와 확인해 주세요.`);
      if (!sameVer(ver[i] ?? "", verOf(line, LINE_VER)))
        throw new FormError(`${where}이 화면을 연 뒤에 다른 사람이 고쳤습니다. 내가 적던 내용은 다시 채워 두었습니다. 확인하고 한 번 더 저장하면 내 내용으로 저장됩니다.`);
      changes.push(ch);
    }
    // 표 안에서 「줄 추가」로 적은 새 줄: 아무것도 적지 않은 줄은 건너뛴다. 한 줄이라도 잘못되면 하나도 저장·등록하지 않는다
    const nc1 = all(fd, "n_cate1"), nt1 = all(fd, "n_cate1_text"), nt2 = all(fd, "n_cate2_text"), nprice = all(fd, "n_price"), nqty = all(fd, "n_qty");
    const ndays = all(fd, "n_days"), nexe = all(fd, "n_execute"), nco = all(fd, "n_company"), nrm = all(fd, "n_remark"), nadj = all(fd, "n_adjust");
    // 새 항목마다 하나씩 온 표(repo/itemOnce.ts)
    const once = all(fd, "n_once");
    if ([nt1, nt2, nprice, nqty, ndays, nexe, nco, nrm, nadj, once].some((a) => a.length !== nc1.length))
      throw new FormError("새 항목의 입력 칸이 어긋났습니다. 화면을 새로 불러온 뒤 다시 등록해 주세요.");
    if (nc1.length > NEW_LINE_MAX) throw new FormError(`새 항목은 한 번에 ${NEW_LINE_MAX}개까지 등록할 수 있습니다.`);
    const locked = projectLocked(p);
    const fresh: { v: LineInput; once: string }[] = [];
    for (let i = 0; i < nc1.length; i++) {
      const raw = { cate1: nc1[i], cate1_text: nt1[i], cate2_text: nt2[i], price: nprice[i], qty: nqty[i], days: ndays[i], execute: nexe[i], company: nco[i], remark: nrm[i], adjust: nadj[i] };
      const where = `${rowName(i, "새 ")} 항목: `;
      if (itemTouched(newVals(raw), locked)) fresh.push({ v: await readNew(raw, where), once: once[i] });
    }
    if (!changes.length && !fresh.length) redirect(withMsg(back, "바뀐 내용이 없습니다."));
    // 고친 항목만 있어도 표를 적는다: 답이 끊긴 화면이 저장됐는지 물을 때(submit-check) 「안 됐다」고 잘못 답하지 않게
    if (!(await firstTime(fd))) redirect(withMsg(back, "이미 저장되었습니다. 저장이 두 번 전송되어 한 번만 저장했습니다."));
    const { saved, made, reopened } = await tx(async (c) => {
      // 같은 표로 이미 등록된 새 항목(같은 전송이 두 번 온 것)은 다시 넣지 않는다
      const add: LineInput[] = [];
      for (const f of fresh) if (await claimItem(f.once, c)) add.push(f.v);
      // 실제로 바꿀 것이 없으면 프로젝트를 건드리지 않는다: 그사이 난 팀장 승인까지 풀렸다
      if (!changes.length && !add.length) return { saved: [], made: [], reopened: false };
      if (add.some((v) => !canAddLine(me, p, isAdjustInput(v)))) throw new FormError(LOCKED_ADD);
      // 잠긴 프로젝트는 고칠 줄이 없고(lineEditable) 관리팀의 조정 줄만 들어온다(canAddLine)
      await lockOpenProject(p.pro_num, c, locked && !changes.length);
      const held = await lockLinesForEdit(changes.map((ch) => ch.line), c);
      for (const ch of changes) await writeRow(ch, held.get(Number(ch.line.num))!, me.neo_id, c);
      const made: Line[] = [], saved: { before: Line; after: Line }[] = [];
      for (const v of add) made.push((await getLine(await insertLine(p.pro_num, v, me.neo_id, c), c))!);
      for (const { line } of changes) saved.push({ before: line, after: (await getLine(line.num, c))! });
      return { saved, made, reopened: await reopenLeaderReview(p.pro_num, me, "견적 항목 수정", c) };
    });
    for (const { before, after } of saved)
      await audit(me, { kind: "line", action: "수정", num: before.num, pro: p.pro_num, title: lineTitle(before), before, after });
    await auditNew(me, made, locked);
    const done = [changes.length ? `${changes.length}건을 저장했습니다.` : "", made.length ? `새 항목 ${made.length}건을 등록했습니다.` : "", fresh.length > made.length ? `앞서 이미 등록된 새 항목 ${fresh.length - made.length}건은 다시 등록하지 않았습니다.` : ""].filter(Boolean).join(" ");
    redirect(withMsg(back, done + (reopened ? REOPEN_NOTE : "") + (await boundNote(p.pro_num, changes.map((c) => c.line.num)))));
  }, "/projects");
}

/**
 * 표의 한 줄만 바로 저장한다 (옛 화면의 줄 「수정」 단추: 분류·금액·업체명·비고). 화면을 옮기지 않고 답만 돌려주므로 다른 줄에 적던 내용이 남는다.
 * 검사는 일괄 저장과 같다. now·ver: 지금 저장된 내용과 그 지문. 저장했으면 저장한 트랜잭션에서 읽은 것, 겹쳤으면 다른 사람이 고친 것(화면이 내가 고친 칸과 합친다)
 */
export type RowReply = Reply & { now?: Vals };
export async function saveLineRow(input: { pro_num: number; num: number; ver: string; once: string } & Record<keyof RawCells, string>): Promise<RowReply> {
  const s = (k: keyof RawCells) => String(input?.[k] ?? "");
  const raw = { cate1: s("cate1"), cate1_text: s("cate1_text"), cate2_text: s("cate2_text"), price: s("price"), qty: s("qty"), days: s("days"), execute: s("execute"), company: s("company"), remark: s("remark"), adjust: s("adjust") };
  return reply<RowReply>(Object.values(raw), async () => {
    const me = await requireUser();
    const p = await projectFor(me, idOf(input?.pro_num));
    const lineNum = idOf(input?.num);
    const line = lineNum ? await getLine(lineNum) : undefined;
    if (!line || line.pro_num !== p.pro_num) throw new FormError("그사이 지워진 항목입니다. 화면을 새로 불러와 확인해 주세요.");
    const now = verOf(line, LINE_VER);
    const pay = (await paymentForLine(p.pro_num, line.num)) ?? null;
    const ch = await readRow(line, raw, pay);
    if (!ch) return { ok: true, msg: "바뀐 내용이 없습니다.", ver: now, now: rowVals(line) };
    if (!lineEditable(line, p, pay)) throw new FormError("그사이 페이먼트 결재가 진행되어 고칠 수 없습니다. 화면을 새로 불러와 확인해 주세요.");
    const sent = String(input?.ver ?? "");
    if (!sameVer(sent, now))
      return { ok: false, msg: "이 화면을 연 뒤에 다른 사람이 이 항목을 고쳐 아직 저장하지 않았습니다. 다른 사람이 고친 칸은 새 값으로 바꾸었고, 둘 다 고친 칸은 내가 적은 값을 두고 아래에 다른 사람의 값을 보였습니다. 확인하고 「수정」을 한 번 더 누르면 저장됩니다.", ver: now, now: rowVals(line) };
    await holdOnce(input?.once);
    const { after, reopened } = await tx(async (c) => {
      await lockOpenProject(p.pro_num, c);
      await writeRow(ch, await lockLineForEdit(line, c), me.neo_id, c);
      return { after: (await getLine(line.num, c))!, reopened: await reopenLeaderReview(p.pro_num, me, "견적 항목 수정", c) };
    });
    await audit(me, { kind: "line", action: "수정", num: line.num, pro: p.pro_num, title: lineTitle(line), before: line, after });
    return { ok: true, msg: "저장했습니다." + (reopened ? REOPEN_NOTE : "") + (await boundNote(p.pro_num, [line.num])), ver: verOf(after, LINE_VER), now: rowVals(after) };
  });
}

/**
 * 승인이 끝난 프로젝트의 줄에서 경영관리가 업체명만 고친다 (비어 있거나 업체 등록의 이름과 달라 지급요청을 올릴 수 없을 때).
 * 화면을 옮기지 않고 답만 돌려준다: 다른 항목에 적던 업체명이 남는다. now: 그사이 다른 사람이 고쳤을 때 지금 저장된 업체명
 */
export async function saveCompany(input: { pro_num: number; num: number; was: string; company: string; once: string }): Promise<Reply & { now?: string }> {
  return reply<Reply & { now?: string }>([input?.company], async () => {
    const me = await requireUser();
    const p = await projectFor(me, idOf(input?.pro_num));
    const lineNum = idOf(input?.num);
    const line = lineNum ? await getLine(lineNum) : undefined;
    if (!line || line.pro_num !== p.pro_num) throw new FormError("그 항목은 이미 지워졌습니다. 화면을 새로 불러와 확인해 주세요.");
    const company = checkLen(String(input?.company ?? "").trim(), 45, "업체명");
    if (!company) throw new FormError("업체명을 적어 주세요.");
    if (company === (line.quo_company ?? "").trim()) return { ok: true, msg: "바뀐 내용이 없습니다." };
    await holdOnce(input?.once);
    try {
      const after = await fixLineCompany(me, p.pro_num, line.num, String(input?.was ?? ""), company);
      await audit(me, { kind: "line", action: "수정", num: line.num, pro: p.pro_num, title: lineTitle(line), before: line, after, note: "승인이 끝난 프로젝트의 업체명만 고침" });
    } catch (e) {
      if (e instanceof CompanyMoved) return { ok: false, msg: "그사이 다른 사람이 업체명을 고쳤습니다. 칸 아래 값을 확인하고 「저장」을 한 번 더 누르면 내 내용으로 저장됩니다.", now: e.now };
      throw e;
    }
    return { ok: true, msg: "업체명을 저장했습니다." };
  });
}

export async function removeLine(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const p = await projectFor(me, num(fd, "pro_num"));
    const back = safePath(str(fd, "back", 1000), `/projects/${p.pro_num}/lines`);
    const line = await getLine(num(fd, "num"));
    if (!line || line.pro_num !== p.pro_num) redirect(withMsg(back, "이미 삭제된 항목입니다."));
    // 법카사용 줄은 법인카드 사용 내역과 함께 지운다(removeCardUse). 여기서는 사용 내역이 없어진 옛 줄만 경영관리가 지운다.
    const orphanCard = isCardLine(line) && isMgmt(me) && !projectLocked(p) && !(line.card_num && (await getCardUse(line.card_num)));
    // 반려된 지급요청에 묶인 줄을 지우면 지급요청이 없는 줄을 가리키게 된다
    const pay = (await paymentForLine(p.pro_num, line.num)) ?? null;
    if (!orphanCard && !lineEditable(line, p, pay)) throw new FormError("페이먼트 결재가 진행 중이거나 승인된 항목은 지울 수 없습니다.");
    if (pay) throw new FormError(`페이먼트(P.NO ${pay.num})에 묶인 항목입니다. 페이먼트를 먼저 지워 주세요.`);
    // 화면을 연 때의 지문과 견준다. 잠근 뒤에는 lockLineForEdit 가 여기서 읽은 항목과 다시 견준다
    if (!sameVer(str(fd, "_ver", 40), verOf(line, LINE_VER))) throw new FormError("이 화면을 연 뒤에 다른 사람이 이 항목을 고쳐 삭제하지 않았습니다. 바뀐 내용을 확인하고, 그래도 지우려면 「삭제」를 다시 눌러 주세요.");
    const reopened = await tx(async (c) => {
      await lockOpenProject(p.pro_num, c);
      await deleteLine(await lockLineForEdit(line, c, { forDelete: true, mayDropOrphanCard: isMgmt(me) }), c);
      return reopenLeaderReview(p.pro_num, me, "견적 항목 삭제", c);
    });
    await audit(me, { kind: "line", action: "삭제", num: line.num, pro: p.pro_num, title: lineTitle(line), before: line });
    redirect(withMsg(back, "삭제했습니다." + (reopened ? REOPEN_NOTE : "")));
  }, "/projects");
}
