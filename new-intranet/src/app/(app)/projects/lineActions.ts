"use server";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { projectFor } from "@/lib/guards";
import { afterSave } from "@/lib/afterSave";
import { all, backOf, checkLen, FormError, formErrors, StaleForm, idOf, INT_MAX, intOf, num, rowName, str, withMsg } from "@/lib/form";
import { bodySig, CHANGED, claimRow, firstTime, leftNote, leftRows, noteRow, noteRows, pruneOnceTokens, reply, rowsOnce, run, sameVer, skipNote, STALE_ROW, STALE_SAVE, usedRow, verOf, type Reply, type UsedRow } from "@/lib/action";
import { dropToken, keepResult } from "@/lib/once";
import { bulkProblem } from "@/lib/ver";
import { pool, tx, type Db } from "@/lib/db";
import { adjustPicked, adjustReasonProblem, adjustStatusOf, canAddLine, countInput, isCardLine, lineAmounts, LINE_STATUS, lineEditable, lineStateOf, lockedProject, NEW_LINE_MAX, projectLocked, type LinePay } from "@/lib/rules";
import { isMgmt, teamName } from "@/lib/roles";
import { deleteLine, getLine, insertLine, LINE_VER, lineTitle, updateLine, updateLineCells, type Line, type LineInput, type LockedLine } from "@/lib/repo/lines";
import { linePayments, paymentForLine } from "@/lib/repo/payments";
import { linePos, moveBeside } from "@/lib/repo/lineOrder";
import { fixLineCompany, GONE_LINE, isOrphanCardLine, lockLineForEdit, lockLinesForEdit, offMsg, offWhy } from "@/lib/repo/lineLock";
import { lockOpenProject, reopenLeaderReview, REOPEN_NOTE } from "@/lib/repo/projects";
import { CATE1_ETC, CATE2_NONE, isFreeCate2 } from "@/lib/cateRules";
import { cateChoiceNote, findCate2ByName, holdRefs, stoppedPartnerNote } from "@/lib/repo/masters";
import { audit } from "@/lib/audit";
import { MAX_LINE, won } from "@/lib/money";
import { newLineTouched } from "@/lib/lineMerge";

/** 한 줄 금액의 위 끝: 100억 원 미만 (자릿수를 잘못 적은 값이 그대로 저장되지 않게. 지금까지 가장 큰 줄은 1억 원 안쪽) */
const MAX_AMOUNT = MAX_LINE;

/** 한 줄의 칸이 폼 안에서 어디인지: 칸 이름의 머리말(EntryCells 의 pre)과 몇 번째 줄인가. 화면이 틀린 칸을 표시할 때 쓴다 */
type Cell = (name: string) => { name: string; i: number };
const cellIn = (pre: string, i = 0): Cell => (name) => ({ name: pre + name, i });
type Bad = ReturnType<typeof formErrors>;

/** 여러 줄을 읽는 동안 줄마다 나온 잘못을 한 묶음으로 모은다. 첫 줄에서 멈추면 고칠 때마다 다음 줄의 잘못을 또 알렸다 */
const keepBad = (bad: Bad, e: unknown, at: Cell) => {
  if (!(e instanceof FormError)) throw e;
  if (!e.at?.length) return bad.add(e.message, at("cate1"));
  for (const x of e.at) bad.add(x.why ?? e.message, x);
};

/** 한 줄의 숫자·글자 검사. where 는 여러 줄 입력에서 "3번째 줄: " 같은 머리말. 틀린 칸은 bad 에 담고 NaN 을 준다(부르는 쪽이 끝에 bad.end) */
function amounts(raw: { price: unknown; qty: unknown; days: unknown; execute?: unknown }, where: string, bad: Bad, at: Cell) {
  // 단가·실행가는 마이너스를 받는다(옛 자료에도 있다). 실행가가 마이너스인 줄은 조정 줄(지급 없음). 수량·일수는 0 이상
  const price = bad.take(at("price"), () => intOf(raw.price, `${where}단가`, { min: -MAX_AMOUNT, max: MAX_AMOUNT }), NaN);
  // 수량·일수를 비우면 1로 본다 (미리보기와 같은 규칙 rules.countInput)
  const qty = bad.take(at("qty"), () => intOf(countInput(raw.qty), `${where}수량`, { max: INT_MAX }), NaN);
  const days = bad.take(at("days"), () => intOf(countInput(raw.days), `${where}일수`, { max: INT_MAX }), NaN);
  const execute = bad.take(at("execute"), () => intOf(raw.execute ?? 0, `${where}실행가`, { min: -MAX_AMOUNT, max: MAX_AMOUNT }), NaN);
  const { expect } = lineAmounts({ price, qty, days });
  if (![price, qty, days].some(Number.isNaN) && (!Number.isSafeInteger(expect) || Math.abs(expect) > MAX_AMOUNT))
    bad.add(`${where}단가 × 수량 × 일수가 너무 큽니다. 한 항목은 ${MAX_AMOUNT.toLocaleString("ko-KR")}원까지 입력할 수 있습니다. 숫자를 확인해 주세요.`, at("price"));
  return { price, qty, days, execute };
}

/** 새 줄 하나를 읽는다. 틀린 칸이 여럿이면 모두 담아 한 번에 던진다. bad: 부르는 쪽이 먼저 찾은 잘못 */
function lineOf(
  raw: { cate1: unknown; cate2: unknown; cate1_text: string; cate2_text: string; price: unknown; qty: unknown; days: unknown; execute?: unknown; company?: string; remark: string; adjust?: unknown },
  where: string, at: Cell, bad = formErrors(),
): LineInput {
  const cate1 = idOf(raw.cate1);
  if (!cate1) bad.add(`${where}대분류를 선택해 주세요.`, at("cate1"));
  if (cate1 === CATE1_ETC && !raw.cate1_text.trim()) bad.add(`${where}대분류 '기타'는 대분류 이름을 직접 입력해 주세요.`, at("cate1_text"));
  const cate1_text = bad.take(at("cate1_text"), () => checkLen(raw.cate1_text.trim(), 45, `${where}대분류 이름`), "");
  const cate2_text = bad.take(at("cate2_text"), () => checkLen(raw.cate2_text.trim(), 500, `${where}소분류 이름`), "");
  if (!String(raw.price ?? "").trim()) bad.add(`${where}단가를 입력해 주세요.`, at("price"));
  const a = amounts(raw, where, bad, at);
  const company = bad.take(at("company"), () => checkLen((raw.company ?? "").trim(), 500, `${where}업체`), "");
  const remark = bad.take(at("remark"), () => checkLen(raw.remark.trim(), 500, `${where}비고`), "");
  const adjust = picked(raw.adjust);
  const why = adjustReasonProblem(adjustStatusOf(adjust, a.execute) === LINE_STATUS.adjust, raw.remark.trim(), where);
  if (why) bad.add(why, at("remark"));
  bad.end();
  return { cate1, cate2: idOf(raw.cate2), cate1_text, cate2_text, ...a, company, remark, adjust };
}

/** 화면의 「조정」 칸 값 (숨은 칸 "Y"/"") */
const picked = (v: unknown) => String(v ?? "").trim() === "Y";

/** 답이 끊긴 뒤 제외하고 다시 보낸 항목 가운데 이미 등록되어 남아 있는 것의 안내(action.leftRows). money: 그 화면에서 적는 금액. fixed: 이번 저장에서 고친 항목(남은 줄 아는 것이라 알리지 않는다) */
async function leftLines(fd: FormData, sent: string[], proNum: number, money: "quo_expect" | "quo_execute", c: Db, fixed: number[] = []) {
  const left: string[] = [];
  for (const ref of await leftRows(fd, sent, c, all(fd, "n_gone"))) {
    if (fixed.includes(Number(ref))) continue;
    const l = await getLine(Number(ref), c);
    if (l && Number(l.pro_num) === proNum) left.push(`${lineTitle(l)} · ${won(l[money])}원`);
  }
  return leftNote(left);
}

/** 사전 견적 줄 등록 (옛 quotation_ok): 실행가·업체 없이 견적가만. 표에 적은 여러 줄을 한 번에 등록한다. */
export async function addQuoteLines(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    // 이미 저장한 전송인지부터 본다: 첫 저장 뒤 프로젝트가 잠기거나 분류가 바뀌었다고 저장 안 된 것처럼 알리지 않게
    const back = `/projects/${num(fd, "pro_num")}/quotation`;
    // 줄 표(_row_once)는 2027-01-02 앞의 화면이 보내지 않는다: 그때는 폼의 표 하나로만 막는다
    const tokens = all(fd, "_row_once"), byRow = tokens.length > 0;
    if (!(await firstTime(fd, { rows: byRow }))) redirect(withMsg(back, "이미 등록되었습니다. 저장이 두 번 전송되어 한 번만 등록했습니다."));
    const once = rowsOnce(fd);
    const c1 = all(fd, "cate1"), c2 = all(fd, "cate2"), t1 = all(fd, "cate1_text"), t2 = all(fd, "cate2_text");
    const price = all(fd, "price"), qty = all(fd, "qty"), days = all(fd, "days"), remark = all(fd, "remark");
    // 칸 수가 어긋나면 다른 줄의 금액·분류가 섞인다(saveLinesBulk 와 같은 규칙)
    // 소분류 번호(cate2)는 칸이 둘이던 옛 화면만 보낸다: 지금은 실행가 화면처럼 이름 한 칸이다
    if ([t1, t2, price, qty, days, remark, ...(c2.length ? [c2] : []), ...(byRow ? [tokens] : [])].some((a) => a.length !== c1.length)) throw new FormError("견적 항목의 입력 칸 수가 일치하지 않습니다. 화면을 새로 불러온 뒤 다시 등록해 주세요.");
    if (c1.length > NEW_LINE_MAX) throw new FormError(`견적 항목은 한 번에 ${NEW_LINE_MAX}개까지 등록할 수 있습니다.`);
    // 아무것도 적지 않은 줄은 건너뛴다. 수량·일수만 적었어도(기본값 1이 아니면) 적은 것이다: 말없이 빼지 않고 빠진 칸을 알린다
    // 이미 등록된 줄은 분류·잠김을 검사하기 전에 가린다: 첫 저장 뒤 바뀐 규칙으로 거절하지 않는다
    const todo: { i: number; raw: RawNew & { [K in keyof RawNew]: string }; token: string; sig: string }[] = [], known: UsedRow[] = [], sent: string[] = [];
    for (const [i, c] of c1.entries()) {
      const raw = { cate1: c, cate1_text: t1[i], cate2_text: t2[i], price: price[i], qty: qty[i], days: days[i], execute: "", company: "", remark: remark[i], adjust: "" };
      if (!newTouched(raw)) continue;
      const token = tokens[i], sig = newSig(raw), used = byRow ? await once.known(token, sig) : null;
      if (byRow) sent.push(token);
      if (used) known.push(used);
      else todo.push({ i, raw, token, sig });
    }
    if (known.length && !todo.length) {
      dropToken(); // 저장할 것이 없어 표를 쓰지 않는다
      redirect(withMsg(back, [skipNote(known.map((u) => u.made)), await leftLines(fd, sent, num(fd, "pro_num"), "quo_expect", pool())].filter(Boolean).join(" ")));
    }
    const p = await projectFor(me, num(fd, "pro_num"));
    if (projectLocked(p)) throw new FormError(`${lockedProject(p)}는 견적을 바꿀 수 없습니다.`);
    // 안내에 적는 줄 번호는 화면에서 본 차례다: 빈 줄을 빼고 다시 세면 다른 줄을 가리킨다
    const list: { v: LineInput; where: string; token: string; sig: string }[] = [], bad = formErrors();
    for (const { i, raw, token, sig } of todo) {
      const where = c1.length > 1 ? `${rowName(i)} 항목: ` : "", at = cellIn("", i);
      try {
        list.push({ v: c2.length && !isFreeCate2(idOf(c2[i])) ? await oldPick({ ...raw, cate2: c2[i] }, where, at) : await readNew(raw, where, at), where, token, sig });
      } catch (e) { keepBad(bad, e, at); }
    }
    bad.end();
    if (!list.length) throw new FormError("등록할 항목이 없습니다. 대분류와 단가를 입력해 주세요.");
    const msg = await tx(async (c) => {
      await lockOpenProject(p.pro_num, me, c);
      await holdRefs(c, { cates: list.map(({ v }) => v), companies: list.map(({ v }) => v.company) });
      const out: number[] = [], mine: string[] = [], again = [...known];
      // 위에서 본 뒤 그사이 분류가 중지·삭제됐으면 insertLine 이 멈춘다: 몇 번째 항목인지 붙여 알린다
      for (const { v, where, token, sig } of list) {
        const used = byRow ? await once.claim(token, sig, c) : null;
        if (used) { again.push(used); continue; }
        out.push(await insertLine(p.pro_num, v, me.neo_id, c).catch((e) => { throw e instanceof FormError ? new FormError(`${where}${e.message}`) : e; }));
        if (byRow) mine.push(token);
      }
      // 변경 기록은 같은 트랜잭션에서(동시-16)
      for (const id of out) {
        const neo = await getLine(id, c);
        await audit(me, { kind: "line", action: "추가", num: id, pro: p.pro_num, title: lineTitle(neo), after: neo, note: "사전견적 항목" }, c);
      }
      const reopened = out.length > 0 && (await reopenLeaderReview(p.pro_num, me, "견적 항목 추가", c));
      const did = out.length ? `견적 항목 ${out.length}건을 등록했습니다.${reopened ? REOPEN_NOTE : ""}` : "";
      const left = byRow ? await leftLines(fd, sent, p.pro_num, "quo_expect", c) : "";
      if (byRow) await noteRows(fd, sent, mine.map((token, k) => ({ token, ref: out[k] })), did, c);
      return keepResult([did, skipNote(again.map((u) => u.made)), left].filter(Boolean).join(" "), back);
    });
    redirect(afterSave(back, msg, { kind: "lines", id: p.pro_num }));
  }, "/projects");
}
/** 소분류를 번호로 보낸 옛 견적서 화면의 줄. 없어졌거나 짝이 안 맞거나 사용 중지한 분류는 새 줄에 고를 수 없다 */
async function oldPick(raw: { [K in keyof RawNew]: string } & { cate2: string }, where: string, at: Cell): Promise<LineInput> {
  const v = lineOf(raw, where, at), note = await cateChoiceNote(v.cate1, v.cate2);
  if (note) throw new FormError(`${where}${note}`, at("cate1"));
  return v;
}

/**
 * 지급요청서에 묶인 줄의 실행가를 고쳤을 때 붙이는 안내. 요청서는 묶인 항목의 실행가 합계가 달라졌을 때만 금액 칸을 다시 채우므로(payAmount.requestAmounts)
 * 같은 기준으로 알린다: 예전엔 비고만 고쳐도 금액이 다시 채워진다고 했다(5차 검토 68). 저장 트랜잭션 안에서 찾는다.
 */
async function boundNote(proNum: number, changes: Change[], c: Db): Promise<string> {
  const diff = new Map<number, number>();
  for (const { line, v } of changes) {
    const d = v.execute - Number(line.quo_execute ?? 0);
    const pay = d ? await paymentForLine(proNum, line.num, c) : undefined;
    if (pay) diff.set(pay.num, (diff.get(pay.num) ?? 0) + d);
  }
  const hit = [...diff].filter(([, d]) => d).map(([num]) => num);
  if (!hit.length) return "";
  return ` 이 항목이 묶인 페이먼트(P.NO ${hit.join(", ")})를 열면 금액 칸이 새 실행가로 다시 채워집니다. 확인하고 저장(승인요청)해야 요청 금액이 바뀝니다.`;
}

/** 새 줄 하나에 적은 값 (페이먼트 표 안의 새 줄). 소분류는 한 칸: 그 대분류의 소분류 이름과 같으면 그 소분류, 아니면 직접 적은 이름 */
type RawNew = { cate1: unknown; cate1_text: unknown; cate2_text: unknown; price: unknown; qty: unknown; days: unknown; execute: unknown; company: unknown; remark: unknown; adjust: unknown };
const txt = (v: unknown) => String(v ?? "").trim();
const newTouched = (r: RawNew) =>
  newLineTouched({ c1: idOf(r.cate1), t1: txt(r.cate1_text), t2: txt(r.cate2_text), price: txt(r.price), qty: txt(r.qty), days: txt(r.days), exe: txt(r.execute), company: txt(r.company), remark: txt(r.remark) });

/**
 * 새 줄에 적은 그대로의 지문. 「등록」과 「일괄 저장」이 같은 줄을 같은 것으로 보도록 꾸밈(쉼표·빈칸·비운 수량)만 맞춘다.
 * 분류표에서 찾은 번호는 넣지 않는다: 이미 등록된 줄인지를 분류·잠김 검사보다 먼저 보아야 하고, 그사이 분류표가 바뀌어도 같은 줄은 같은 줄이다.
 */
const newSig = (r: RawNew) => {
  const n = (v: unknown) => txt(v).replace(/[,\s원]/g, "");
  const c1 = idOf(r.cate1);
  return bodySig([c1, c1 === CATE1_ETC ? txt(r.cate1_text) : "", txt(r.cate2_text), n(r.price), n(countInput(r.qty)), n(countInput(r.days)), n(r.execute) || "0", txt(r.company), txt(r.remark), picked(r.adjust)]);
};

/** at: 그 줄의 칸이 폼 안에서 어디인지. 틀린 칸이 여럿이면 모두 담아 던진다 */
async function readNew(raw: RawNew, where: string, at: Cell): Promise<LineInput> {
  const cate1 = idOf(raw.cate1), t2 = txt(raw.cate2_text), bad = formErrors();
  // 없어졌거나 사용 중지한 분류는 새 줄에 고를 수 없다. 소분류는 이름으로 찾는다
  const stop1 = cate1 ? await cateChoiceNote(cate1, CATE2_NONE) : "";
  if (stop1) throw new StaleForm(`${where}${stop1}`, at("cate1"));
  const { hit, note } = !cate1 || cate1 === CATE1_ETC ? { hit: undefined, note: "" } : await findCate2ByName(cate1, t2);
  if (note) throw new StaleForm(`${where}${note}`, at("cate2_text"));
  const stopCo = await stoppedPartnerNote(txt(raw.company));
  if (stopCo) bad.add(`${where}${stopCo}`, at("company"));
  return lineOf({
    cate1, cate2: hit ? hit.NUM : CATE2_NONE, cate1_text: txt(raw.cate1_text), cate2_text: hit ? "" : t2,
    price: raw.price, qty: raw.qty, days: raw.days, execute: txt(raw.execute) || "0", company: txt(raw.company), remark: txt(raw.remark), adjust: raw.adjust,
  }, where, at, bad);
}

/** 변경 기록은 저장과 같은 트랜잭션(c) 안에서 적는다: 밖에서 다시 읽으면 그사이 남이 저장한 값이 내 기록에 섞인다(동시-16). locked: 잠근 뒤의 승인 상태(lockOpenProject) */
async function auditNew(me: Awaited<ReturnType<typeof requireUser>>, proNum: number, ids: number[], locked: boolean, c: Db) {
  for (const id of ids) {
    const made = await getLine(id, c);
    await audit(me, { kind: "line", action: "추가", num: id, pro: proNum, title: lineTitle(made), after: made, ...(locked ? { note: "승인이 끝난 프로젝트에 관리팀이 조정 항목 추가" } : {}) }, c);
  }
}

/** 새 줄이 조정 줄로 저장되는가 (고른 「조정」 또는 마이너스 실행가) */
const isAdjustInput = (v: LineInput) => adjustStatusOf(!!v.adjust, Number(v.execute ?? 0)) === LINE_STATUS.adjust;
type Locked = Parameters<typeof lockedProject>[0];
const lockedAdd = (p: Locked) => `${lockedProject(p)}에는 항목을 추가할 수 없습니다. 이미 완료된 지급을 조정하는 항목은 관리팀이 추가할 수 있습니다.`;

/** 잠긴 프로젝트에 이 사람이 조정 줄조차 더할 수 없으면 적은 값을 검사하기 전에 알린다: 고쳐도 저장할 수 없는 값을 고치라고 하지 않는다(4차 검토 7) */
const mustAdd = (me: Awaited<ReturnType<typeof requireUser>>, p: Parameters<typeof canAddLine>[1]) => {
  if (!canAddLine(me, p, true)) throw new StaleForm(lockedAdd(p));
};
/**
 * 앞서 보낸 등록이 이미 들어갔는데(응답만 끊김) 그 뒤에 고쳐 다시 보냈다: 고친 값을 말없이 버리지도, 한 줄 더 만들지도 않는다(4차 검토 2).
 * 어느 항목인지 이름을 적고 번호(num)를 함께 준다: 검색 조건 때문에 안 보이는 항목을 고치라고 했다(5차 검토 69).
 */
async function takenLine({ ref, made }: UsedRow, c?: Db): Promise<{ msg: string; num?: number }> {
  const was = ref ? await getLine(Number(ref), c) : undefined;
  if (ref && !was) return { msg: "처음 보낸 내용으로 등록한 항목은 그 뒤 삭제되었습니다. 필요하면 이 새 항목을 「제외」로 취소하고 「항목 추가」로 다시 입력해 주세요." + firstNote([made]) };
  return { msg: `${CHANGED}${was ? ` 위 표의 「${lineTitle(was)}」 항목입니다.` : ""} 수정한 뒤 이 새 항목은 「제외」로 취소해 주세요.${firstNote([made])}`, num: was?.num };
}
const ADDED = "등록했습니다.";
/** 이미 등록된 새 항목의 첫 저장 안내. 답이 끊긴 사람은 풀린 팀장 승인을 아직 듣지 못했다. 「등록했습니다」뿐이면 더 알릴 것이 없다 */
const firstNote = (made: (string | undefined)[]) => {
  const said = [...new Set(made)].filter((m) => m && m !== ADDED);
  return said.length ? ` 첫 저장 결과: ${said.join(" ")}` : "";
};
/** 이미 쓴 표로 다시 온 「등록」의 답 */
async function usedReply(u: UsedRow, c: Db): Promise<Reply> {
  if (u.same) return { ok: true, msg: "이미 등록되었습니다." + firstNote([u.made]) };
  const t = await takenLine(u, c);
  return { ok: false, stale: true, msg: t.msg, line: t.num };
}
/** 일괄 저장을 되돌리고, 안내가 가리키는 항목(num)을 보이며 돌아간다 */
class LineTaken extends FormError {
  constructor(msg: string, readonly num?: number) { super(msg); }
}

/**
 * 페이먼트 표 안의 새 줄 하나를 바로 등록한다 (옛 payment_ok. 등록된 줄들이 있는 표에서 「줄 추가」).
 * 화면을 옮기지 않고 답만 돌려주므로 다른 줄에 적던 내용이 남는다. 줄 수정은 saveLineRow·saveLinesBulk (옛 payment_modi)
 */
export async function addLineRow(input: { pro_num: number; once: string } & Record<keyof RawNew, string>): Promise<Reply> {
  const s = (k: keyof RawNew) => String(input?.[k] ?? "");
  const raw = { cate1: s("cate1"), cate1_text: s("cate1_text"), cate2_text: s("cate2_text"), price: s("price"), qty: s("qty"), days: s("days"), execute: s("execute"), company: s("company"), remark: s("remark"), adjust: s("adjust") };
  return reply(Object.values(raw), async () => {
    const me = await requireUser();
    // 이미 등록한 전송인지부터 본다: 첫 등록 뒤 담당 팀이 바뀌거나 프로젝트가 잠기거나 분류가 사용 중지돼도 등록 안 된 것처럼 알리지 않게
    const once = String(input?.once ?? ""), sig = newSig(raw);
    const used = await usedRow(once, sig);
    if (used?.same) return usedReply(used, pool());
    const p = await projectFor(me, idOf(input?.pro_num));
    // 고쳐서 다시 보낸 것은 프로젝트를 볼 수 있는지 본 뒤에 어느 항목인지 알린다
    if (used) return usedReply(used, pool());
    mustAdd(me, p);
    const v = await readNew(raw, "", cellIn("n_"));
    const locked = projectLocked(p);
    if (!canAddLine(me, p, isAdjustInput(v))) throw new StaleForm(lockedAdd(p));
    await pruneOnceTokens();
    const done = await tx(async (c) => {
      const still = await lockOpenProject(p.pro_num, me, c, locked);
      const claim = await claimRow(once, c, sig);
      if (!claim.first) return { again: await usedReply(claim, c) };
      const id = await insertLine(p.pro_num, v, me.neo_id, c);
      const msg = ADDED + ((await reopenLeaderReview(p.pro_num, me, "견적 항목 추가", c)) ? REOPEN_NOTE : "");
      await noteRow(once, id, msg, c);
      await auditNew(me, p.pro_num, [id], still, c);
      return { msg };
    });
    if (done.again) return done.again;
    return { ok: true, msg: done.msg };
  }, input?.once);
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
async function readCate(line: Line, raw: RawCells, where: string, bad: Bad, at: Cell): Promise<Change["cat"] | null> {
  if (raw.cate1 === undefined || raw.cate1 === null) return null; // 분류 칸이 없는 옛 화면에서 온 전송
  const cate1 = idOf(raw.cate1);
  const t1 = String(raw.cate1_text ?? "").trim();
  const t2 = String(raw.cate2_text ?? "").trim();
  const etc1 = cate1 === CATE1_ETC;
  const same = cate1 === Number(line.cate1_num ?? 0) && (!etc1 || t1 === (line.cate1_name ?? "").trim()) && t2 === (line.cate2_name ?? "").trim();
  if (same) return null;
  const got = { cate1, cate2: CATE2_NONE, cate1_text: t1, cate2_text: t2 };
  if (!cate1) {
    bad.add(`${where}대분류를 선택해 주세요.`, at("cate1"));
    return got;
  }
  // 없어졌거나 사용 중지한 대분류로는 바꿀 수 없다. 이 줄에 이미 적혀 있던 분류는 그대로 둘 수 있다
  const keep = { cate1: line.cate1_num, cate2: line.cate2_num };
  const stop1 = await cateChoiceNote(cate1, CATE2_NONE, keep);
  if (stop1) throw new StaleForm(`${where}${stop1}`, at("cate1"));
  if (etc1 && !t1) bad.add(`${where}대분류 '기타'는 대분류 이름을 직접 입력해 주세요.`, at("cate1_text"));
  bad.take(at("cate1_text"), () => checkLen(t1, 45, `${where}대분류 이름`), "");
  bad.take(at("cate2_text"), () => checkLen(t2, 500, `${where}소분류 이름`), "");
  if (etc1) return got;
  const { hit, note } = await findCate2ByName(cate1, t2, keep);
  if (note) throw new StaleForm(`${where}${note}`, at("cate2_text"));
  if (hit) return { cate1, cate2: hit.NUM, cate1_text: "", cate2_text: "" };
  // 직접 적은 소분류: 원래 '기타'(107)로 적혀 있던 줄은 그 번호를 그대로 둔다
  const cur2 = Number(line.cate2_num ?? 0);
  return { cate1, cate2: cate1 === Number(line.cate1_num ?? 0) && isFreeCate2(cur2) && cur2 ? cur2 : CATE2_NONE, cate1_text: "", cate2_text: t2 };
}

/**
 * 표의 한 줄에 적은 값을 검사해 읽는다. DB 내용과 같으면 null (저장할 것이 없다).
 * pay: 이 줄을 담은 페이먼트(없으면 null). 묶였는지는 줄 상태 칸이 아니라 페이먼트로 본다(lineStateOf: 상태가 '페이먼트등록'으로 남은 옛 묶인 줄이 있다)
 */
async function readRow(line: Line, raw: RawCells, pay: LinePay | null, at: Cell): Promise<Change | null> {
  const where = whereOf(line), bad = formErrors();
  const a = amounts(raw, where, bad, at);
  const state = lineStateOf(line, pay);
  const open = !isCardLine(line) && state === LINE_STATUS.registered;
  const wasAdjust = !isCardLine(line) && state === LINE_STATUS.adjust;
  // 「조정」 칸이 없는 옛 화면에서 온 전송은 지금 상태를 그대로 둔다
  const pick = raw.adjust === undefined || raw.adjust === null ? adjustPicked(line) : picked(raw.adjust);
  const v = {
    ...a,
    company: bad.take(at("company"), () => checkLen(String(raw.company ?? ""), 500, `${where}업체`), ""),
    remark: bad.take(at("remark"), () => checkLen(String(raw.remark ?? ""), 500, `${where}비고`), ""),
    adjust: pick,
  };
  // 사용 중지한 업체로는 바꿀 수 없다. 이 항목에 이미 적혀 있던 업체명은 그대로 둘 수 있다
  const stopCo = await stoppedPartnerNote(v.company, line.quo_company);
  if (stopCo) bad.add(`${where}${stopCo}`, at("company"));
  const cat = await readCate(line, raw, where, bad, at);
  const nowAdjust = adjustStatusOf(pick, a.execute) === LINE_STATUS.adjust;
  // 페이먼트(임시저장·반려)에 묶인 줄은 조정 줄로 바꿀 수 없다: 지급 없는 줄이 지급 요청에 묶여 남는다. 이미 「조정」이거나 마이너스였던 옛 줄은 그대로 둔다.
  // 같은지보다 먼저 본다: 묶인 줄은 조정 여부를 견주지 않으므로, 「조정」만 켠 저장이 말없이 버려지고 저장됐다고 했다(5차 검토 9)
  if (!open && !wasAdjust && ((pick && !adjustPicked(line)) || (a.execute < 0 && Number(line.quo_execute ?? 0) >= 0)))
    bad.add(`${where}페이먼트에 묶인 항목은 조정 항목으로 바꾸거나 실행가를 마이너스로 바꿀 수 없습니다. 페이먼트를 먼저 삭제한 뒤 수정해 주세요.`, at("execute"));
  // 칸의 잘못부터 모두 알린다: 읽지 못한 칸이 있으면 아래에서 같은지 견줄 수 없다
  bad.end();
  const same =
    v.price === Number(line.quo_price ?? 0) && v.qty === Number(line.quo_soo ?? 0) && v.days === Number(line.quo_day ?? 0) &&
    v.execute === Number(line.quo_execute ?? 0) && v.company.trim() === (line.quo_company ?? "").trim() && v.remark.trim() === (line.quo_remark ?? "").trim() &&
    // 묶인 줄은 조정 줄이 될 수 없으므로(아래) 조정 여부는 아직 페이먼트로 올리지 않은 줄에서만 견준다
    (!(open || wasAdjust) || nowAdjust === wasAdjust);
  if (same && !cat) return null;
  // 조정 줄은 사유(비고)가 있어야 한다. 사유 없는 옛 마이너스 줄은 고쳐 저장할 때부터 요구한다 (2026-12-17 사용자 결정)
  const why = adjustReasonProblem(nowAdjust && (open || wasAdjust), v.remark, where);
  if (why) throw new FormError(why, { ...at("remark"), why });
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
    const back = backOf(fd, `/projects/${num(fd, "pro_num")}/lines`);
    // 이미 저장된 전송인지부터 본다: 응답이 끊긴 뒤 다시 누르면 앞 저장이 지문을 바꿔 놓아 「내용이 바뀌었다」고 거절했다
    if (!(await firstTime(fd, { rows: true }))) redirect(withMsg(back, "이미 저장되었습니다. 저장이 두 번 전송되어 한 번만 저장했습니다."));
    const p = await projectFor(me, num(fd, "pro_num"));
    const nc1 = all(fd, "n_cate1"), nt1 = all(fd, "n_cate1_text"), nt2 = all(fd, "n_cate2_text"), nprice = all(fd, "n_price"), nqty = all(fd, "n_qty");
    const ndays = all(fd, "n_days"), nexe = all(fd, "n_execute"), nco = all(fd, "n_company"), nrm = all(fd, "n_remark"), nadj = all(fd, "n_adjust"), nonce = all(fd, "n_once");
    if ([nt1, nt2, nprice, nqty, ndays, nexe, nco, nrm, nadj, nonce].some((a) => a.length !== nc1.length))
      throw new FormError("새 항목의 입력 칸 수가 일치하지 않습니다. 화면을 새로 불러온 뒤 다시 등록해 주세요.");
    if (nc1.length > NEW_LINE_MAX) throw new FormError(`새 항목은 한 번에 ${NEW_LINE_MAX}개까지 등록할 수 있습니다.`);
    const news = nc1.map((c, i): RawNew => ({ cate1: c, cate1_text: nt1[i], cate2_text: nt2[i], price: nprice[i], qty: nqty[i], days: ndays[i], execute: nexe[i], company: nco[i], remark: nrm[i], adjust: nadj[i] }));
    const nums = all(fd, "l_num").map(idOf);
    const ver = all(fd, "l_ver"), price = all(fd, "l_price"), qty = all(fd, "l_qty"), days = all(fd, "l_days");
    const exe = all(fd, "l_execute"), company = all(fd, "l_company"), remark = all(fd, "l_remark");
    const c1 = all(fd, "l_cate1"), t1 = all(fd, "l_cate1_text"), t2 = all(fd, "l_cate2_text"), adj = all(fd, "l_adjust");
    if ([ver, price, qty, days, exe, company, remark].some((a) => a.length !== nums.length))
      throw new FormError("항목의 입력 칸 수가 일치하지 않습니다. 화면을 새로 불러온 뒤 다시 수정해 주세요.");
    // 줄마다 분류 칸이 정확히 하나씩 왔을 때만 분류를 읽는다 (어긋나면 다른 줄의 분류가 바뀐다)
    const withCate = c1.length === nums.length && t1.length === nums.length && t2.length === nums.length;
    // 「조정」 칸도 줄마다 하나씩 왔을 때만 읽는다 (어긋나면 다른 줄이 조정 줄이 된다)
    const withAdjust = adj.length === nums.length;
    // 화면이 「고친 줄」 표시를 줄마다 보냈으면 고친 줄만 본다. 손대지 않은 줄까지 견주면 남이 고치거나 지운 줄마다 내가 고친 것처럼 막혔다
    const dirty = all(fd, "l_dirty");
    const untouched = (i: number) => dirty.length === nums.length && dirty[i] !== "Y";
    const changes: Change[] = [];
    const payOf = await linePayments(p.pro_num);
    // 그사이 달라진 항목은 하나만 찾고 멈추지 않고 모두 모아 알린다: 지워진 항목은 돌아온 표에서 사라지므로, 다른 항목 이야기만 하면 거기 적은 내용이 말없이 없어진다
    const gone: string[] = [], sealed: string[] = [], card: string[] = [], stuck: string[] = [], stale: string[] = [];
    const bad = formErrors();
    let fine = 0, wrong = false;
    for (let i = 0; i < nums.length; i++) {
      if (untouched(i)) continue;
      const line = nums[i] ? await getLine(nums[i]) : undefined;
      if (!line || line.pro_num !== p.pro_num) {
        gone.push(`「${t2[i]?.trim() || company[i]?.trim() || "이름 없는 항목"}」`);
        continue;
      }
      // 고칠 수 있는 항목인지, 남이 고쳤는지는 적은 값이 맞는지와 따로 본다. 적은 값부터 보면 이미 결재가 진행된 항목에 「금액을 확인해 주세요」라고만 알렸다(4차 검토 7)
      const off = !lineEditable(line, p, payOf.get(line.num) ?? null) ? { locked: sealed, card, stuck }[offWhy(p, line)] : !sameVer(ver[i] ?? "", verOf(line, LINE_VER)) ? stale : null;
      let ch: Change | null = null;
      const at = cellIn("l_", i);
      try {
        ch = await readRow(line, {
          cate1: withCate ? c1[i] : undefined, cate1_text: t1[i], cate2_text: t2[i],
          price: price[i], qty: qty[i], days: days[i], execute: exe[i], company: company[i] ?? "", remark: remark[i] ?? "",
          adjust: withAdjust ? adj[i] : undefined,
        }, payOf.get(line.num) ?? null, at);
      } catch (e) {
        if (!(e instanceof FormError)) throw e;
        if (!off || off === stale) keepBad(bad, e, at), (wrong = true);
        off?.push(`「${lineTitle(line)}」`);
        continue;
      }
      if (!ch) continue;
      if (off) off.push(`「${lineTitle(line)}」`);
      else fine++;
      changes.push(ch);
    }
    // 표 안에서 「줄 추가」로 적은 새 줄: 아무것도 적지 않은 줄은 건너뛴다. 한 줄이라도 잘못되면 하나도 저장·등록하지 않는다
    const fresh: { v: LineInput; once: string; sig: string; where: string }[] = [];
    const known: UsedRow[] = []; // 줄 「등록」이나 앞선 저장으로 이미 등록된 새 줄: 분류·잠김을 검사하지 않고 건너뛴다(addLineRow 와 같다)
    const sent: string[] = [];
    const taken = (e: LineTaken): never => redirect(withMsg(back, e.message, "error") + (e.num ? `&showline=${e.num}` : ""));
    for (const [i, raw] of news.entries()) {
      if (!newTouched(raw)) continue;
      const where = `${rowName(i, "새 ")} 항목: `, sig = newSig(raw);
      sent.push(nonce[i]);
      const used = await usedRow(nonce[i], sig), at = cellIn("n_", i);
      const stop = wrong || [gone, sealed, card, stuck, stale].some((x) => x.length); // 이미 저장할 수 없다: 새 줄에서도 고칠 칸만 더 찾는다
      if (used && !used.same) {
        if (stop) continue;
        const t = await takenLine(used, pool());
        taken(new LineTaken(where + t.msg, t.num));
      }
      if (used) {
        known.push(used);
        continue;
      }
      if (stop && !canAddLine(me, p, true)) continue;
      mustAdd(me, p);
      try {
        fresh.push({ v: await readNew(raw, where, at), once: nonce[i], sig, where });
      } catch (e) { keepBad(bad, e, at); wrong = true; }
    }
    // 화면에 다시 채워지는 것: 고칠 수 있는 항목과, 더할 수 있는 새 항목
    const more = canAddLine(me, p, true) && news.some(newTouched);
    let miss: FormError | undefined;
    try { bad.end(); } catch (e) { miss = e as FormError; }
    const problem = bulkProblem({ gone, locked: sealed, card, stuck, stale, bad: miss ? [miss.message] : [], rest: more || fine > 0, p });
    if (problem) throw new FormError(problem, miss?.at);
    const againNote = (list: UsedRow[]) => skipNote(list.map((u) => (u.made === ADDED ? undefined : u.made)), "새 항목 ");
    const locked = projectLocked(p);
    if (fresh.some(({ v }) => !canAddLine(me, p, isAdjustInput(v)))) throw new StaleForm(lockedAdd(p));
    if (!changes.length && !fresh.length) {
      dropToken(); // 저장할 것이 없어 표를 쓰지 않는다
      redirect(withMsg(back, [againNote(known) || "바뀐 내용이 없습니다.", await leftLines(fd, sent, p.pro_num, "quo_execute", pool())].filter(Boolean).join(" ")));
    }
    const msg = await tx(async (c) => {
      // 잠긴 프로젝트는 고칠 줄이 없고(lineEditable) 관리팀의 조정 줄만 들어온다(canAddLine)
      const still = await lockOpenProject(p.pro_num, me, c, locked && !changes.length);
      const held = await lockLinesForEdit(changes.map((ch) => ch.line), c, fresh.length > 0);
      await holdRefs(c, {
        cates: [...changes.flatMap((ch) => ch.cat ?? []), ...fresh.map(({ v }) => v)],
        companies: [...changes.filter((ch) => teamName(ch.v.company) !== teamName(held.get(Number(ch.line.num))!.quo_company)).map((ch) => ch.v.company), ...fresh.map(({ v }) => v.company)],
      });
      for (const ch of changes) await writeRow(ch, held.get(Number(ch.line.num))!, me.neo_id, c);
      const out: { id: number; once: string }[] = [], again = [...known];
      for (const { v, once, sig, where } of fresh) {
        const claim = await claimRow(once, c, sig);
        if (claim.first) {
          const id = await insertLine(p.pro_num, v, me.neo_id, c);
          out.push({ id, once });
        } else if (!claim.same) {
          const t = await takenLine(claim, c);
          throw new LineTaken(where + t.msg, t.num);
        } else again.push(claim);
      }
      const reopened = changes.length || out.length ? await reopenLeaderReview(p.pro_num, me, "견적 항목 수정", c) : false;
      for (const ch of changes)
        await audit(me, { kind: "line", action: "수정", num: ch.line.num, pro: p.pro_num, title: lineTitle(ch.line), before: { ...ch.line, ...held.get(Number(ch.line.num)) }, after: await getLine(ch.line.num, c) }, c);
      await auditNew(me, p.pro_num, out.map((x) => x.id), still, c);
      // 결과 안내도 저장과 함께 확정한다: 커밋 뒤에 찾다 실패하면 저장된 것을 실패로 알리고(5차 검토 56), 다시 보낸 사람은 풀린 승인·다시 채워질 금액을 듣지 못한다
      const note = (reopened ? REOPEN_NOTE : "") + (await boundNote(p.pro_num, changes, c));
      const did = [changes.length ? `${changes.length}건을 저장했습니다.` : "", out.length ? `새 항목 ${out.length}건을 등록했습니다.` : ""].filter(Boolean).join(" ");
      const left = await leftLines(fd, sent, p.pro_num, "quo_execute", c, changes.map((ch) => Number(ch.line.num)));
      await noteRows(fd, sent, out.map((x) => ({ token: x.once, ref: x.id })), did + note, c);
      return keepResult([did + note, againNote(again), left].filter(Boolean).join(" "), back);
    }).catch((e) => {
      if (e instanceof LineTaken) return taken(e);
      throw e;
    });
    redirect(withMsg(back, msg));
  }, "/projects");
}

/** 남이 먼저 고친 줄: 화면(LineCells)이 줄을 새로 받아 내가 고친 칸만 남긴다 */
const staleRow: Reply = { ok: false, msg: STALE_ROW, stale: true };

/**
 * 표의 한 줄만 바로 저장한다 (옛 화면의 줄 「수정」 단추: 분류·금액·업체명·비고). 화면을 옮기지 않고 답만 돌려주므로 다른 줄에 적던 내용이 남는다.
 * 검사는 일괄 저장과 같다.
 */
export async function saveLineRow(input: { pro_num: number; num: number; ver: string } & Record<keyof RawCells, string>): Promise<Reply> {
  const s = (k: keyof RawCells) => String(input?.[k] ?? "");
  const raw = { cate1: s("cate1"), cate1_text: s("cate1_text"), cate2_text: s("cate2_text"), price: s("price"), qty: s("qty"), days: s("days"), execute: s("execute"), company: s("company"), remark: s("remark"), adjust: s("adjust") };
  return reply(Object.values(raw), async () => {
    const me = await requireUser();
    const p = await projectFor(me, idOf(input?.pro_num));
    const lineNum = idOf(input?.num);
    const line = lineNum ? await getLine(lineNum) : undefined;
    if (!line || line.pro_num !== p.pro_num) throw new StaleForm(GONE_LINE);
    const now = verOf(line, LINE_VER);
    const pay = (await paymentForLine(p.pro_num, line.num)) ?? null;
    // 고칠 수 있는 항목인지 먼저 보고, 그다음 적은 값을 본다(4차 검토 7)
    if (!lineEditable(line, p, pay)) throw new StaleForm(offMsg(p, line, "수정할"));
    const sent = String(input?.ver ?? "");
    const old = !sameVer(sent, now);
    let ch: Change | null;
    try {
      ch = await readRow(line, raw, pay, cellIn("l_"));
    } catch (e) {
      // 남이 고친 항목이면 새 값부터 받아 온다. 적은 값의 잘못은 다시 누를 때 알린다
      if (old && e instanceof FormError) return staleRow;
      throw e;
    }
    if (!ch) return { ok: true, msg: "바뀐 내용이 없습니다.", ver: now };
    if (old) return staleRow;
    const done = await tx(async (c) => {
      await lockOpenProject(p.pro_num, me, c);
      const held = await lockLineForEdit(line, c);
      await writeRow(ch, held, me.neo_id, c);
      const reopened = await reopenLeaderReview(p.pro_num, me, "견적 항목 수정", c);
      const after = await getLine(line.num, c);
      await audit(me, { kind: "line", action: "수정", num: line.num, pro: p.pro_num, title: lineTitle(line), before: { ...line, ...held }, after }, c);
      return { reopened, after, bound: await boundNote(p.pro_num, [ch], c) };
    }).catch((e) => {
      // 잠근 뒤 다시 보니 그사이 누가 고쳤다(lineLock): 줄을 새로 받아 내가 고친 칸만 남기도록 줄 저장 안내로 돌려준다
      if (e instanceof FormError && e.message === STALE_SAVE) return null;
      throw e;
    });
    if (done === null) return staleRow;
    const { reopened, after, bound } = done;
    return { ok: true, msg: "저장했습니다." + (reopened ? REOPEN_NOTE : "") + bound, ver: verOf(after, LINE_VER) };
  });
}

const lockedOrder = (p: Locked) => `${lockedProject(p)}는 항목의 순서를 바꿀 수 없습니다.`;

/**
 * 항목을 beside 의 바로 위나 아래로 옮긴다(▲▼는 한 칸, 끌기는 여러 칸). 바꾼 순서는 실행가·견적서·완료보고서 화면과 인쇄에 똑같이 쓰인다(lineOrder.ts).
 * beside: 화면에서 놓을 자리에 보이던 항목. 「몇 칸」 대신 「이 항목의 위(아래)」로 받아, 응답이 끊겨 다시 보내도 두 번 옮겨지지 않는다.
 * to: 화면이 보던 대로면 몇 번째가 되는가. 안내에만 쓴다(놓인 자리가 다르면 그사이 순서가 바뀐 것이다).
 * 금액·내용은 바뀌지 않으므로 팀장 승인은 풀지 않는다. 화면을 옮기지 않아 다른 항목에 적던 내용이 남는다.
 */
export async function moveLine(input: { pro_num: number; num: number; by: number; beside: number; to: number }): Promise<Reply> {
  return reply([], async () => {
    const me = await requireUser();
    const p = await projectFor(me, idOf(input?.pro_num));
    if (projectLocked(p)) throw new StaleForm(lockedOrder(p));
    const line = await getLine(idOf(input?.num));
    if (!line || line.pro_num !== p.pro_num) throw new StaleForm(GONE_LINE);
    const by = Number(input?.by) < 0 ? -1 : 1;
    const side = by < 0 ? "위" : "아래";
    return tx(async (c): Promise<Reply> => {
      await lockOpenProject(p.pro_num, me, c);
      const moved = await moveBeside(p.pro_num, line.num, by, idOf(input?.beside), c);
      if (!moved) throw new StaleForm("그사이 항목이 삭제되어 순서를 바꾸지 않았습니다. 화면에 새로 불러온 순서를 확인하고 다시 눌러 주세요.");
      if (moved.from === moved.to) return { ok: true, msg: "", moved };
      // 기록에는 잠근 뒤의 항목 이름을 적는다: 잠금을 기다리는 사이 다른 사람이 고쳤을 수 있다
      const [now, beside] = [await getLine(line.num, c), await getLine(idOf(input?.beside), c)];
      const at = `「${lineTitle(beside)}」 바로 ${side}(${moved.to}번째)`;
      await audit(me, { kind: "line", action: "수정", num: line.num, pro: p.pro_num, title: lineTitle(now), note: `항목 순서를 ${moved.from}번째에서 ${at}로 옮김` }, c);
      // 그사이 다른 사람이 순서를 바꿔 화면에서 본 자리와 다른 자리에 놓였으면 어디에 놓였는지 알린다
      return { ok: true, msg: moved.to === Number(input?.to) ? "" : `그사이 순서가 바뀌어 있어 ${at}에 놓았습니다.`, moved };
    }, undefined, { readCommitted: true });
  });
}

/** 승인이 끝난 프로젝트의 줄에서 경영관리가 업체명만 고친다 (비어 있거나 업체 등록의 이름과 달라 지급요청을 올릴 수 없을 때) */
export async function fixCompany(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const p = await projectFor(me, num(fd, "pro_num"));
    const back = backOf(fd, `/projects/${p.pro_num}/lines`);
    const line = await getLine(num(fd, "num"));
    if (!line || line.pro_num !== p.pro_num) redirect(withMsg(back, "그 항목은 이미 삭제되었습니다.", "error"));
    const company = checkLen(String(fd.get("company") ?? "").trim(), 500, "업체명");
    if (!company) throw new FormError("업체명을 입력해 주세요.");
    if (company === (line.quo_company ?? "").trim()) redirect(withMsg(back, "바뀐 내용이 없습니다."));
    const stopCo = await stoppedPartnerNote(company, line.quo_company);
    if (stopCo) throw new FormError(stopCo);
    const r = await fixLineCompany(me, p.pro_num, line.num, String(fd.get("was") ?? ""), company, async (c, before) => {
      await audit(me, { kind: "line", action: "수정", num: line.num, pro: p.pro_num, title: lineTitle(before), before, after: await getLine(line.num, c), note: "승인이 끝난 프로젝트의 업체명만 수정" }, c);
    });
    if (r === "changed") throw new FormError(STALE_SAVE); // 화면(CompanyFix)이 내가 적은 이름과 다른 사람이 저장한 이름을 함께 보인다(5차 검토 14)
    redirect(withMsg(back, "업체명을 저장했습니다."));
  }, "/projects");
}

export async function removeLine(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const p = await projectFor(me, num(fd, "pro_num"));
    const back = backOf(fd, `/projects/${p.pro_num}/lines`);
    const line = await getLine(num(fd, "num"));
    if (!line || line.pro_num !== p.pro_num) redirect(withMsg(back, "이미 삭제된 항목입니다."));
    // 법카사용 줄은 법인카드 사용 내역과 함께 지운다(removeCardUse). 여기서는 사용 내역과 짝이 끊긴 옛 줄만 경영관리가 지운다.
    const orphanCard = isMgmt(me) && !projectLocked(p) && (await isOrphanCardLine(line));
    // 반려된 지급요청에 묶인 줄을 지우면 지급요청이 없는 줄을 가리키게 된다
    const pay = (await paymentForLine(p.pro_num, line.num)) ?? null;
    if (!orphanCard && !lineEditable(line, p, pay)) throw new FormError(offMsg(p, line, "삭제할"));
    if (pay) throw new FormError(`페이먼트(P.NO ${pay.num})에 묶인 항목입니다. 페이먼트를 먼저 삭제해 주세요.`);
    const reopened = await tx(async (c) => {
      await lockOpenProject(p.pro_num, me, c);
      // 지우기 단추가 있던 화면이 본 내용(_ver)과 견준다: 화면을 연 뒤 남이 고친 항목을 말없이 지우지 않게(5차 검토 31)
      const held = await lockLineForEdit(line, c, { forDelete: true, seen: str(fd, "_ver", 40), mayDropOrphanCard: isMgmt(me) });
      // 지운 내용은 잠근 뒤 읽은 줄로 남긴다 (화면을 열 때 읽은 줄로 남기면 그사이 고친 금액이 기록에서 사라진다)
      const gone = await getLine(line.num, c);
      const at = await linePos(p.pro_num, line.num, c);
      await deleteLine(held, c);
      await audit(me, { kind: "line", action: "삭제", num: line.num, pro: p.pro_num, title: lineTitle(gone), before: gone, note: `${at}번째 항목` }, c);
      return reopenLeaderReview(p.pro_num, me, "견적 항목 삭제", c);
    }, undefined, { readCommitted: true });
    redirect(withMsg(back, "삭제했습니다." + (reopened ? REOPEN_NOTE : "")));
  }, "/projects");
}
