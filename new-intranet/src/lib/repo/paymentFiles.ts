/**
 * 페이먼트 증빙 파일(app_file·app_payment_file). 누가 보고 올리고 뺄 수 있는지, 언제 지우는지의 규칙은 여기 한 곳이다.
 *   - 보기: 그 페이먼트를 볼 수 있는 사람(payments.canSeePayment. 본인이 올린 것은 팀을 옮긴 뒤에도). 저장 전 파일은 올린 사람만.
 *   - 올리기: 등록자와 관리팀·대표. 승인이 난 뒤에는 추가만 되고(「승인 뒤 추가」로 표시) 제외·종류 바꾸기는 안 된다(12-28 사용자 결정).
 *     반려되면 승인이 모두 풀려 처음부터 다시 결재하므로 다시 제외할 수 있다(잘못된 증빙을 바꾸는 것이 반려의 뜻). 뺀 것은 변경 기록에 남는다.
 *   - 저장 전 페이먼트의 파일은 「프로젝트 + 묶은 항목」 지문과 올린 사람으로 잡아 두었다가, 저장할 때 그 페이먼트에 붙인다.
 *     저장이 거절되거나 화면을 닫았다 다시 열어도, 휴대폰으로 올리고 PC 로 저장해도 남아 있다.
 *   - 지우기: 페이먼트에서 떨어진 지 UNLINKED_KEEP_DAYS 일, 올린 지 FILE_KEEP_YEARS 년(pruneFiles).
 */
import "server-only";
import { createHash } from "node:crypto";
import { crc32 } from "node:zlib";
import { exec, nowKst, one, pool, rows, snapshot, tx, type Db } from "../db";
import { BusyError, FormError, StaleForm } from "../form";
import { canSeeProject, type Member } from "../roles";
import { groupPickProblem, isOpenLine, lineStatusOf, linkedExecSum, paymentEditable, type LineState } from "../rules";
import { audit, FILE_SWEEP_ACTION, SYSTEM_ACTOR } from "../audit";
import { shownAccount } from "../bankAccount";
import { FILE_NAMES, fileSay } from "../fileLog";
import { josa } from "../josa";
import { logError } from "../log";
import { kstYear } from "../dates";
import { newOnceToken } from "../onceToken";
import { storedAmount, won } from "../money";
import { QUO_NUM_LEN } from "../schema";
import { getSettings } from "../settings";
import { savesBlocked } from "../cutover";
import { withOnceSlot } from "../once";
import { enterSave } from "../saveGate";
import { taxNameOf } from "../taxFormula";
import { savedAmounts } from "../payAmount";
import { expiredSql, goneSql } from "../paymentTables";
import { sameVer, verOf } from "../ver";
import { putFile, removeFile } from "../fileStore";
import {
  BAD_TYPE, cleanFileName, FILE_KEEP_YEARS, filesSeen, HEIC_TYPE, isHeic, MAX_FILE_BYTES, MAX_DRAFT_FILES, MAX_FILES, maxFiles, RESTORE_DAYS, sniffMime, TOO_BIG, tooMany, UNLINKED_KEEP_DAYS,
  type FileKind, type FileView, type PayFacts,
} from "../fileKinds";
import {
  anyPaymentFor, canHandlePayment, canSeePayment, canWritePayment, execSum, getPayment, inList, lockLines, lockPayment, PAYMENT_BODY, PAYMENT_LOCK_TX, paymentsForProject, visiblePaymentNums, type Payment,
} from "./payments";
import { readPayment } from "./paymentRead";
import { getLines } from "./lines";
import { getProject, lockSeenProject, type Project } from "./projects";

type FileRow = {
  id: number; obj_key: string; name: string; mime: string; bytes: number; crc32: number; kind: string; token: string | null; draft_key: string | null;
  by_no: number; by_id: string; by_name: string; uploaded_at: string; purged_at: string | null; pay_num: number | null; late: number | null; /** 열 수 없는가(paymentTables.goneSql) */ gone: number;
};
const SELECT = `SELECT F.*, L.pay_num, L.late, ${goneSql("F")} gone FROM app_file F LEFT JOIN app_payment_file L ON L.file_id = F.id`;
const viewOf = (f: FileRow): FileView => ({
  id: Number(f.id), name: f.name, mime: f.mime, bytes: Number(f.bytes), kind: f.kind, by: f.by_name, at: String(f.uploaded_at).slice(0, 16), late: !!Number(f.late), gone: !!Number(f.gone), token: f.token ?? undefined,
});

const NO_PAY = "페이먼트를 찾을 수 없습니다. 그사이 삭제되었을 수 있습니다.";
const NO_FILE = "첨부 파일을 찾을 수 없습니다. 그사이 제외되었을 수 있습니다.";
const NO_LINES = "파일을 첨부할 항목을 찾을 수 없습니다. 실행가·페이먼트 등록 화면에서 다시 선택해 주세요.";
const UNKNOWN = "확인할 수 없음";
/** 저장하기 전 증빙의 변경 기록 제목 */
const UNSAVED = "저장하지 않은 페이먼트";
const NOT_YOURS = "등록자와 관리팀·대표만 파일을 첨부하거나 제외할 수 있습니다.";
const LOCKED = "승인이 난 페이먼트의 증빙은 제외하거나 바꿀 수 없습니다. 추가만 할 수 있습니다.";

/** 앱이 스스로 지운 증빙의 변경 기록에 적는 이름 */
const SYSTEM = { neo_id: SYSTEM_ACTOR, neo_name: "시스템" };
/**
 * 파일을 닫는(다시는 붙지 않게 하는) 트랜잭션. 직원이 저장한 것이 아니다: 붙이기에 실패한 뒤 치우는 것까지 저장으로 세면
 * 「첨부하지 않았습니다」가 「저장했습니다. 다만…」으로 바뀐다. 누른 사람의 팀이 그사이 바뀌었어도 치우기는 해야 하므로 자격도 보지 않는다
 */
const CLOSE_TX = { ...PAYMENT_LOCK_TX, notSave: true };

/** 페이먼트를 여는 화면(guards.projectOfPayment)과 같은 규칙 */
const canOpen = (me: Member, p: Payment, project: Project | undefined): project is Project => !!project && canSeePayment(me, p) && canHandlePayment(me, p, project);

/** 저장 전 파일의 주인인가. 아이디가 아니라 직원 번호로 본다: 직원을 지우고 같은 아이디로 다시 등록하면 다른 사람이다 */
const mineIs = (f: { by_no: number }, me: Member) => Number(f.by_no) === Number(me.neo_no);

/** 어디에 붙은 파일인가: 저장된 페이먼트 또는 아직 저장하지 않은 페이먼트(프로젝트 + 묶은 항목) */
export type Target = { pay: number } | { pro: number; lines: number[] };
export const draftKey = (pro: number, lines: number[]) =>
  createHash("sha256").update(`${pro}:${[...new Set(lines)].sort((a, b) => a - b).join(",")}`).digest("hex");

/**
 * 어느 업체에 줄 돈의 증빙인가. 화면이 본 것을 올리기와 함께 보내, 그사이 업체가 바뀐 페이먼트에 앞 업체의 계산서가 붙지 않게 견준다.
 * 저장된 페이먼트는 그 업체, 저장 전이면 묶은 항목의 업체
 */
export const partyOf = (companies: (string | null | undefined)[]) =>
  createHash("sha256").update([...new Set(companies.map((x) => (x ?? "").trim()))].sort().join("\n")).digest("hex").slice(0, 16);
const PARTY_MOVED = "화면을 연 뒤 업체가 바뀌어 첨부하지 않았습니다. 화면을 새로 불러와 업체를 확인한 뒤 다시 첨부해 주세요.";
const sameParty = (seen: string | undefined, companies: (string | null)[]) => {
  if (seen !== undefined && seen !== partyOf(companies)) throw new FormError(PARTY_MOVED);
};

/** 볼 수 있는 페이먼트만 돌려준다 */
async function visiblePayment(me: Member, num: number): Promise<{ p: Payment; project: Project }> {
  const p = num > 0 ? await getPayment(num) : undefined;
  const project = p ? await getProject(p.pro_num) : undefined;
  // 볼 수 없는 것과 없는 것을 같은 말로 답한다(번호를 훑어 있는지 알아낼 수 없게)
  if (!p || !canOpen(me, p, project)) throw new FormError(NO_PAY);
  return { p, project };
}

export const filesOfPayment = async (num: number, db: Db = pool()): Promise<FileView[]> =>
  (await rows<FileRow>(`${SELECT} WHERE L.pay_num = ? ORDER BY F.id`, [num], db)).map(viewOf);
export const filesOfDraft = async (me: Member, pro: number, lines: number[], db: Db = pool()): Promise<FileView[]> =>
  (await rows<FileRow>(`${SELECT} WHERE F.draft_key = ? AND F.by_no = ? AND L.file_id IS NULL AND F.purged_at IS NULL ORDER BY F.id`, [draftKey(pro, lines), me.neo_no], db)).map(viewOf);

/** 증빙과 함께 볼 지급 내용: 증빙의 금액·계좌와 바로 견줄 수 있게. 페이먼트 화면과 같은 읽기(readPayment)로 모두 같은 때의 값이다 */
export async function viewPayment(me: Member, num: number): Promise<{ files: FileView[]; facts: PayFacts; edit: boolean; ver: string }> {
  const [got, st] = [await readPayment(num), await getSettings()];
  if (!got || !canOpen(me, got.p, got.project)) throw new FormError(NO_PAY);
  const { p, project, files, amount: fixed, lines, account: acc } = got;
  // 숫자로 읽을 수 없는 옛 금액(「미정」 등)은 0이 아니라 적힌 글자 그대로
  const pay = storedAmount(p.pay_money);
  const a = savedAmounts({ rules: st.taxRules, tax: p.tax, payMoney: p.pay_money, fixed, sumExec: execSum(lines), linked: linkedExecSum(p, lines) });
  return {
    files,
    edit: paymentEditable(p),
    // 승인 단추가 보내는 결재 지문과 같은 것: 바로 보기에서 본 것과 승인하려는 화면이 같은 내용인지 견준다(lib/viewed)
    ver: verOf(p, PAYMENT_BODY),
    facts: {
      num, company: p.com_name ?? "", project: project.project_name ?? "", supply: a.known.supply ? won(a.supply) : UNKNOWN, tax: taxNameOf(p.tax), taxAmount: a.known.tax ? a.taxAmount || "0" : UNKNOWN, pay: pay === null ? (p.pay_money ?? "").trim() || UNKNOWN : won(pay),
      account: shownAccount(acc), remark: p.remark ?? "",
    },
  };
}

/** 이 프로젝트에서 내가 볼 수 있는 페이먼트의 증빙 전부(한 번에 받기) */
export async function projectFiles(me: Member, project: Project): Promise<{ id: number; pay: number; company: string; key: string; name: string; bytes: number; crc32: number; kind: string; late: boolean; gone: boolean }[]> {
  if (!canSeeProject(me, project)) return [];
  return snapshot(async (c) => {
    const pays = await paymentsForProject(project.pro_num, c);
    const seen = visiblePaymentNums(me, pays);
    const list = pays.filter((p) => seen.has(p.num));
    if (!list.length) return [];
    const company = new Map(list.map((p) => [Number(p.num), p.com_name ?? ""]));
    return (await rows<FileRow>(`${SELECT} WHERE L.pay_num IN (${inList(list.map((p) => p.num))}) ORDER BY L.pay_num, F.id`, list.map((p) => p.num), c)).map((f) => ({
      id: Number(f.id), pay: Number(f.pay_num), company: company.get(Number(f.pay_num)) ?? "", key: f.obj_key, name: f.name, bytes: Number(f.bytes), crc32: Number(f.crc32), kind: f.kind, late: !!Number(f.late), gone: !!Number(f.gone),
    }));
  });
}

/** 저장 전 파일을 둘 수 있는 항목인가: 페이먼트 등록 화면이 열리고 저장(savePayment)이 받는 항목과 같은 규칙. 어긋나면 올린 파일을 다시 볼 화면이 없다 */
async function linesOpen(t: { pro: number; lines: number[] }, found: (LineState & { num: number; quo_company: string | null })[], db?: Db) {
  if (found.length !== t.lines.length) throw new FormError(NO_LINES);
  if (await anyPaymentFor(t.pro, t.lines, db)) throw new FormError("그사이 이 항목의 페이먼트가 만들어졌습니다. 그 페이먼트를 열어 첨부해 주세요.");
  if (t.lines.join(",").length > QUO_NUM_LEN) throw new FormError(`한 페이먼트에 묶은 항목이 너무 많습니다(${t.lines.length}건). 항목을 나눠 다시 선택해 주세요.`);
  const shut = found.find((l) => !isOpenLine(l));
  if (shut) throw new FormError(`그사이 선택한 항목이 페이먼트로 올릴 수 없는 상태(${lineStatusOf(shut)})로 바뀌어 첨부하지 않았습니다. 실행가·페이먼트 등록 화면에서 확인해 주세요.`);
  const why = groupPickProblem(found.map((l) => l.quo_company));
  if (why) throw new FormError(`첨부하지 않았습니다. ${why}`);
}

/** 올릴 수 있는가. 본문을 받기 전에 먼저 본다(권한 없는 사람이 큰 파일을 보내 서버를 붙잡지 못하게) */
export async function checkTarget(me: Member, t: Target, party?: string): Promise<{ proNum: number; title: string }> {
  if ("pay" in t) {
    const { p, project } = await visiblePayment(me, t.pay);
    if (!canWritePayment(me, p)) throw new FormError(NOT_YOURS);
    sameParty(party, [p.com_name]);
    return { proNum: p.pro_num, title: `P.NO ${p.num} · ${p.com_name ?? ""} · ${project.project_name ?? ""}` };
  }
  const project = t.pro > 0 ? await getProject(t.pro) : undefined;
  if (!project || !canSeeProject(me, project) || !t.lines.length) throw new FormError(NO_LINES);
  const found = await getLines(t.pro, t.lines);
  await linesOpen(t, found);
  sameParty(party, found.map((l) => l.quo_company));
  return { proNum: t.pro, title: project.project_name ?? "" };
}

export const listOf = (me: Member, t: Target, db?: Db) => ("pay" in t ? filesOfPayment(t.pay, db) : filesOfDraft(me, t.pro, t.lines, db));

/** 지금 붙어 있는 증빙. 저장 전 것은 내가 올린 것뿐이라 권한을 따로 보지 않는다 */
export const filesAt = async (me: Member, t: Target): Promise<{ files: FileView[]; edit: boolean; facts?: PayFacts; ver?: string }> =>
  "pay" in t ? viewPayment(me, t.pay) : { files: await filesOfDraft(me, t.pro, t.lines), edit: true };
/** 지금 제외·종류 바꾸기가 되는가(승인 전인가). 바꾼 답에 함께 실어, 화면을 연 뒤 승인·반려된 것을 단추에 맞춘다. 읽지 못하면 모름: 바꾸기는 이미 끝났다 */
export const editableAt = async (t: Target): Promise<boolean | undefined> => {
  if (!("pay" in t)) return true;
  const p = await getPayment(t.pay).catch(() => undefined);
  return p && paymentEditable(p);
};

/** 같은 번호로 먼저 온 올리기를 기다려 주는 시간. 보관함이 답하지 않아도 이 안에는 끝난다(fileStore 의 한도 + DB 잠금 대기) */
const TOKEN_WAIT_SEC = 90;
const TOKEN_BUSY = "먼저 보낸 같은 파일을 아직 처리하고 있습니다. 잠시 뒤 다시 눌러 주세요.";
/**
 * 올리기 번호 하나가 지금 어디까지 갔는가. 다시 올리기(landed)와 취소(cancelUpload)는 이 상태만 보고 정한다. 화면이 짐작한 것은 쓰지 않는다.
 *
 *   상태                                          같은 번호가 또 옴              취소가 옴
 *   (없음) 온 적 없음·실패해 비움                 받는다                         닫힌 줄을 적어 뒤늦게 와도 막는다
 *   open   받았고 아직 붙지 않음                   기다리라고 한다(오래됐으면 닫고 새로 받음)   닫는다
 *   draft  저장 전 칸에 붙음                       그 칸이면 됐다고, 아니면 알린다    그대로 두고 붙었다고 한다
 *   pay    페이먼트에 붙음                         그 페이먼트면 됐다고, 아니면 알린다  그대로 두고 붙었다고 한다
 *   left   붙었던 페이먼트가 없어짐                 알린다                         그대로 둔다(며칠 동안 되살릴 수 있어야 한다)
 *   closed 취소함·붙은 뒤 제외함                   취소한 것이라고 되묻는다         그대로
 *
 * 붙이기(addFile 의 link)는 닫히지 않은 줄에만 되므로, 무엇이 먼저 와도 둘 가운데 하나만 된다.
 */
type Upload = { id: number; at: "open" | "draft" | "pay" | "left" | "closed"; pay_num: number | null; draft_key: string | null; old: boolean };
async function uploadOf(me: Member, token: string, db?: Db, lock = false): Promise<Upload | undefined> {
  const f = await one<{ id: number; draft_key: string | null; purged_at: string | null; last_pay: number | null; pay_num: number | null; old: number }>(
    `SELECT F.id, F.draft_key, F.purged_at, F.last_pay, L.pay_num, F.uploaded_at < DATE_SUB(?, INTERVAL ${TOKEN_WAIT_SEC} SECOND) old
     FROM app_file F LEFT JOIN app_payment_file L ON L.file_id = F.id WHERE F.by_no = ? AND F.token = ?${lock ? " FOR UPDATE" : ""}`,
    [nowKst(), me.neo_no, token], db);
  // 붙은 것을 먼저 본다: 내용을 지운 것(purged_at)도 페이먼트에는 붙어 있다
  return f && { id: Number(f.id), at: f.pay_num ? "pay" : f.purged_at ? "closed" : f.draft_key ? "draft" : f.last_pay ? "left" : "open", pay_num: f.pay_num, draft_key: f.draft_key, old: !!Number(f.old) };
}

/** 같은 번호가 또 왔을 때: 여기 붙어 있으면 true(또 붙이지 않는다), 새로 받아도 되면 false, 나머지는 알린다 */
async function landed(me: Member, t: Target, token: string): Promise<boolean> {
  const f = await uploadOf(me, token);
  if (!f) return false;
  if (f.at === "closed") throw new ClosedAsk(CANCELED);
  if (f.at === "open") {
    if (!f.old) throw new BusyError(TOKEN_BUSY);
    // 닫지 못했으면 읽은 뒤에 먼저 온 올리기가 끝난 것이다: 처음부터 다시 본다
    return (await closeLoose(f.id)) ? false : landed(me, t, token);
  }
  if ("pay" in t ? Number(f.pay_num) === t.pay : f.at === "draft" && f.draft_key === draftKey(t.pro, t.lines)) return true;
  throw new FormError("이미 다른 페이먼트에 첨부한 파일입니다. 화면을 새로 불러와 확인해 주세요.");
}

/** 취소한 번호로 다시 왔다(취소의 답만 못 받은 때, 떠났다가 뒤로 가기로 돌아온 때). 그래도 올리려면 화면이 새 번호로 보낸다 */
export class ClosedAsk extends FormError {}
const CANCELED = "취소하거나 제외한 파일입니다. 그래도 첨부하려면 「다시 올리기」를 눌러 주세요.";
/**
 * 번호를 닫힌 줄로 적어 다시는 붙지 않게 한다. 정리가 RESTORE_DAYS 일 뒤 지운다. 돌려주는 값 = 적었는가(그 번호의 줄이 이미 있으면 false).
 * 취소(cancelUpload)와 제외(takeOffFile)가 쓴다: 제외할 때 번호를 비우기만 하면, 답을 못 받은 다른 화면의 「다시 올리기」가 제외한 파일을 되붙인다
 */
const shutToken = async (by: { no: number; id: string; name: string }, token: string, db?: Db): Promise<boolean> => {
  const now = nowKst();
  return !!(await exec(
    `INSERT IGNORE INTO app_file (obj_key, name, mime, bytes, crc32, kind, token, by_no, by_id, by_name, uploaded_at, unlinked_at, purged_at, wiped_at) VALUES (?,'','',0,0,'',?,?,?,?,?,?,?,?)`,
    [`cancel/${newOnceToken()}`, token, by.no, by.id, by.name, now, now, now, now], db)).affectedRows;
};

/**
 * 올리기를 취소한다. 브라우저가 연결을 끊어도 서버가 이미 받은 파일은 뒤늦게 붙을 수 있어, 그 번호를 닫아 다시는 붙지 않게 한다(위 표).
 * 올리기보다 취소가 먼저 와도 되게, 아직 온 적 없는 번호는 닫힌 줄을 먼저 적어 둔다(정리가 RESTORE_DAYS 일 뒤 지운다).
 * 돌려주는 값 = 이미 붙어 있어 취소하지 못했는가. 그때는 화면이 목록에서 보고 제외한다.
 */
export async function cancelUpload(me: Member, token: string): Promise<boolean> {
  // 그사이 올리기가 스스로 실패해 번호를 비웠으면 한 번 더
  for (let i = 0; i < 3; i++) {
    if (await shutToken({ no: me.neo_no, id: me.neo_id, name: me.neo_name ?? "" }, token)) return false;
    const at = await tx(async (c) => {
      const f = await uploadOf(me, token, c, true);
      if (f?.at === "open") await exec("UPDATE app_file SET purged_at = ? WHERE id = ?", [nowKst(), f.id], c);
      return f?.at;
    }, undefined, CLOSE_TX);
    if (at) return at === "pay" || at === "draft";
  }
  throw new BusyError(TOKEN_BUSY);
}

/** 같은 곳에 이미 붙은 파일과 내용이 같다(붙여넣기를 두 번 누름, 같은 사진을 또 고름). 한 번만 붙인다: 승인 뒤에는 겹친 것을 제외할 수도 없다 */
export class SameFile extends FormError {}
const SAME = "이미 첨부한 것과 같은 파일이라 한 번만 첨부했습니다.";
const notSame = async (me: Member, t: Target, d: { bytes: number; crc: number }, db?: Db) => {
  const [where, args] = "pay" in t ? ["L.pay_num = ?", [t.pay]] : ["F.draft_key = ? AND F.by_no = ? AND L.file_id IS NULL", [draftKey(t.pro, t.lines), me.neo_no]];
  if (await one(`SELECT 1 FROM app_file F LEFT JOIN app_payment_file L ON L.file_id = F.id WHERE ${where} AND NOT ${goneSql("F")} AND F.bytes = ? AND F.crc32 = ? LIMIT 1`, [...args, d.bytes, d.crc], db)) throw new SameFile(SAME);
};
const DROPPED = "보내던 화면이 업로드를 중단해 첨부하지 않았습니다. 다시 눌러 주세요.";

/** 화면을 연 뒤 승인이 났다: 첨부하면 뺄 수 없으므로 올린 사람에게 묻고 다시 보내야 한다 */
export class LateAsk extends FormError {}
const LATE_ASK = "그사이 승인이 난 페이먼트라 첨부하지 않았습니다. 지금 첨부하면 제외할 수 없습니다. 그래도 첨부하려면 「다시 올리기」를 눌러 주세요.";

/** 파일 하나를 올린다. 돌려주는 값 = 지금 붙어 있는 파일 전부. token: 올리기 번호(fileKinds.FILE_TOKEN). lateOk: 승인 뒤라 뺄 수 없음을 올린 사람이 안다. party: 화면이 본 업체(partyOf). signal: 보낸 화면이 연결을 끊었는가 */
export async function addFile(me: Member, t: Target, raw: { name: string; kind: FileKind; data: Uint8Array; token?: string; lateOk?: boolean; party?: string; signal?: AbortSignal }): Promise<FileView[]> {
  const { proNum, title } = await checkTarget(me, t, raw.party);
  if (raw.token && (await landed(me, t, raw.token))) return listOf(me, t);
  const { data } = raw;
  if (!data.length) throw new FormError("빈 파일은 첨부할 수 없습니다.");
  if (data.length > MAX_FILE_BYTES) throw new FormError(TOO_BIG);
  const mime = sniffMime(data);
  if (!mime) throw new FormError(isHeic(data) ? HEIC_TYPE : BAD_TYPE);
  const what = { bytes: data.length, crc: crc32(data) };
  await notSame(me, t, what);
  if ((await listOf(me, t)).length >= maxFiles("pay" in t)) throw new FormError(tooMany("pay" in t));
  const name = cleanFileName(raw.name, mime);
  const now = nowKst();
  const key = `pay/${kstYear()}/${newOnceToken()}`;
  // 줄을 먼저 적고 내용을 둔다: 중간에 끊겨도 줄이 남아 정리(pruneFiles)가 내용까지 지운다. 붙이기는 내용이 다 저장된 뒤에만 한다
  const id = (await exec(
    `INSERT INTO app_file (obj_key, name, mime, bytes, crc32, kind, token, by_no, by_id, by_name, uploaded_at, unlinked_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    [key, name, mime, what.bytes, what.crc, raw.kind, raw.token ?? null, me.neo_no, me.neo_id, me.neo_name ?? "", now, now],
  ).catch((e) => {
    // 같은 번호 둘이 거의 함께 왔다
    if (raw.token && (e as { errno?: number }).errno === 1062) throw new BusyError(TOKEN_BUSY);
    throw e;
  })).insertId;
  let put = false;
  /** 기다리는 사이 닫힌 파일(landed·정리)은 붙이지 않는다 */
  const link = async (sql: string, args: unknown[], c: Db) => {
    if (!(await exec(`UPDATE app_file SET ${sql} WHERE id = ? AND purged_at IS NULL`, [...args, id], c)).affectedRows) throw new BusyError(TOKEN_BUSY);
  };
  const list = await (async () => {
    await putFile(key, data, mime);
    put = true;
    // 큰 파일은 올리는 데 오래 걸린다. 그사이 전환·되살리기가 시작됐으면 붙이지 않는다
    const blocked = await savesBlocked();
    if (blocked) throw new BusyError(blocked);
    // 「취소」는 연결부터 끊는다: 취소 요청이 따로 닿지 못해도 붙이지 않는다
    if (raw.signal?.aborted) throw new BusyError(DROPPED);
    if (!("pay" in t))
      return tx(async (c) => {
        // 페이먼트 저장(savePayment)과 같은 항목을 같은 차례로 잠근다: 저장이 먼저면 여기서 알리고, 여기가 먼저면 저장이 이 파일까지 붙인다.
        // 여러 기기에서 함께 올릴 때 개수도 차례로 센다.
        // 올리는 사이 담당 팀이 바뀌었으면 붙이지 않는다: 등록 화면을 다시 열 수 없다. 저장된 페이먼트는 등록자와 관리팀·대표만 올리고, 이들은 담당 팀과 상관없이 연다
        await lockSeenProject(t.pro, me, c);
        const found = await lockLines(t.pro, t.lines, c);
        await linesOpen(t, found, c);
        sameParty(raw.party, found.map((l) => l.quo_company));
        await notSame(me, t, what, c);
        await link("draft_key = ?, pro_num = ?", [draftKey(t.pro, t.lines), t.pro], c);
        const mine = await filesOfDraft(me, t.pro, t.lines, c);
        if (mine.length > MAX_DRAFT_FILES) throw new FormError(tooMany(false));
        return mine;
      }, undefined, PAYMENT_LOCK_TX);
    return tx(async (c) => {
      const p = await lockPayment(t.pay, c);
      if (!p) throw new FormError(NO_PAY);
      if (!canWritePayment(me, p)) throw new FormError(NOT_YOURS);
      sameParty(raw.party, [p.com_name]);
      await notSame(me, t, what, c);
      const late = !paymentEditable(p);
      if (late && !raw.lateOk) throw new LateAsk(LATE_ASK);
      if ((await filesOfPayment(t.pay, c)).length >= MAX_FILES) throw new FormError(tooMany(true));
      await link("unlinked_at = NULL, last_pay = ?, pro_num = ?", [t.pay, proNum], c);
      await exec("INSERT INTO app_payment_file (pay_num, file_id, late) VALUES (?,?,?)", [t.pay, id, late ? 1 : 0], c);
      await audit(me, { kind: "payment", action: "수정", num: t.pay, pro: proNum, title, note: `증빙 추가${late ? "(승인 뒤)" : ""}: ${fileSay({ kind: raw.kind, name })}` }, c);
      return filesOfPayment(t.pay, c);
    }, undefined, PAYMENT_LOCK_TX);
  })().catch(async (e) => {
    // 붙지 못한 파일은 바로 치운다. 이것도 실패하면 정리(pruneFiles)가 나중에 지운다.
    // 보관함에 두다 실패했으면 닫기만 한다: 답만 늦은 것이면 지금 지워도 뒤늦게 저장되어 남는다. 내용은 정리가 한참 뒤에 지운다
    await closeLoose(id).then(() => (put ? wipe(id) : false)).catch((x) => logError("files", "붙지 못한 첨부를 치우지 못함", x));
    throw e;
  });
  return list;
}

const fileRow = (id: number, db?: Db, lock = false) => one<FileRow>(`${SELECT} WHERE F.id = ?${lock ? " FOR UPDATE" : ""}`, [id], db);
const GONE = `보관 기간(${FILE_KEEP_YEARS}년)이 지나 열 수 없는 파일입니다.`;

/** 파일을 열 수 있는가. 내용은 fileStore 로 따로 연다 */
export async function visibleFile(me: Member, id: number): Promise<FileRow> {
  const f = id > 0 ? await fileRow(id) : undefined;
  if (!f) throw new FormError(NO_FILE);
  // 볼 수 없는 파일과 없는 파일을 같은 말로 답한다
  if (f.pay_num)
    await visiblePayment(me, Number(f.pay_num)).catch((e) => {
      throw e instanceof FormError ? new FormError(NO_FILE) : e;
    });
  else if (!f.draft_key || !mineIs(f, me)) throw new FormError(NO_FILE);
  if (Number(f.gone)) throw new FormError(GONE);
  return f;
}

/**
 * 제외하거나 종류를 바꾼다. 승인이 나지 않은 페이먼트와 저장 전 파일만.
 * t: 화면이 그 파일을 보고 있는 곳. 그사이 다른 곳으로 옮겨 갔으면(저장 전 → 페이먼트) 하지 않고 알린다.
 * away: 파일이 여기 없을 때. 제외는 이미 된 것이라 지금 목록을 돌려주고, 종류 바꾸기는 알린다.
 * was: 화면이 보던 종류. 그사이 다른 사람(다른 기기)이 바꿨으면 말없이 덮지 않고 알린다.
 * fn: 잠근 뒤의 파일로 바꾸고 변경 기록에 적을 말을 돌려준다(바꾼 것이 없으면 "").
 */
const KIND_MOVED = (now: string) => `그사이 증빙 종류가 「${now}」${josa(now, "으로")} 바뀌어 처리하지 않았습니다. 새로 바뀐 목록을 확인하고 다시 해 주세요.`;
async function change(me: Member, t: Target, id: number, was: string | undefined, away: "ok" | "fail", fn: (f: FileRow, c: Db) => Promise<string>): Promise<FileView[]> {
  const missing = async (c: Db) => {
    if (away === "fail") throw new FormError(NO_FILE);
    return listOf(me, t, c);
  };
  const seen = (f: FileRow) => {
    if (was !== undefined && f.kind !== was) throw new FormError(KIND_MOVED(f.kind));
  };
  if (!("pay" in t))
    return tx(async (c) => {
      const f = await fileRow(id, c, true);
      const mine = !!f && mineIs(f, me);
      if (mine && f.pay_num) throw new FormError("그사이 페이먼트가 저장되었습니다. 화면을 새로 불러와 주세요.");
      if (!mine || f.draft_key !== draftKey(t.pro, t.lines)) return missing(c);
      seen(f);
      const note = await fn(f, c);
      // 어느 페이먼트의 것도 아직 아니라 프로젝트에 남긴다
      if (note) await audit(me, { kind: "payment", action: "수정", pro: t.pro, title: UNSAVED, note }, c);
      return listOf(me, t, c);
    }, undefined, PAYMENT_LOCK_TX);
  const { proNum, title } = await checkTarget(me, t);
  return tx(async (c) => {
    const p = await lockPayment(t.pay, c);
    if (!p) throw new FormError(NO_PAY);
    if (!canWritePayment(me, p)) throw new FormError(NOT_YOURS);
    const f = await fileRow(id, c, true);
    if (!f || Number(f.pay_num) !== t.pay) return missing(c);
    if (!paymentEditable(p)) throw new FormError(LOCKED);
    seen(f);
    const note = await fn(f, c);
    if (note) await audit(me, { kind: "payment", action: "수정", num: t.pay, pro: proNum, title, note }, c);
    return listOf(me, t, c);
  }, undefined, PAYMENT_LOCK_TX);
}
export const takeOffFile = (me: Member, t: Target, id: number, was?: string) =>
  change(me, t, id, was, "ok", async (f, c) => {
    await exec("DELETE FROM app_payment_file WHERE file_id = ?", [f.id], c);
    await exec("UPDATE app_file SET unlinked_at = ?, draft_key = NULL, token = NULL WHERE id = ?", [nowKst(), f.id], c);
    if (f.token) await shutToken({ no: f.by_no, id: f.by_id, name: f.by_name }, f.token, c);
    return `증빙 제외: ${fileSay(f)}`;
  });
export const setFileKind = (me: Member, t: Target, id: number, kind: FileKind, was?: string) =>
  change(me, t, id, was, "fail", async (f, c) => {
    if (f.kind === kind) return "";
    if (Number(f.gone)) throw new FormError(GONE);
    await exec("UPDATE app_file SET kind = ? WHERE id = ?", [kind, f.id], c);
    return `증빙 종류: ${fileSay(f)} → ${kind}`;
  });

/**
 * 새 페이먼트를 저장할 때(savePayment 의 alsoSave) 내가 올려 둔 파일을 붙인다.
 * others: 같은 항목에 다른 사람이 올려 둔 것(그 사람 것이라 붙이지 않고 저장한 사람에게 알린다). 「이름 n개」
 */
export async function attachDrafts(me: Member, pro: number, lines: number[], payNum: number, c: Db): Promise<{ n: number; others: string }> {
  const key = draftKey(pro, lines);
  const list = await rows<{ id: number; by_no: number; by_id: string; by_name: string }>("SELECT id, by_no, by_id, by_name FROM app_file WHERE draft_key = ? AND purged_at IS NULL ORDER BY id FOR UPDATE", [key], c);
  const ids = list.filter((x) => mineIs(x, me)).map((x) => x.id);
  if (ids.length) {
    await exec(`INSERT INTO app_payment_file (pay_num, file_id) VALUES ${ids.map(() => "(?,?)").join(",")}`, ids.flatMap((id) => [payNum, id]), c);
    await exec(`UPDATE app_file SET draft_key = NULL, unlinked_at = NULL, last_pay = ?, pro_num = ? WHERE id IN (${inList(ids)})`, [payNum, pro, ...ids], c);
  }
  const by = new Map<string, number>();
  for (const x of list) if (!mineIs(x, me)) by.set(x.by_name || x.by_id, (by.get(x.by_name || x.by_id) ?? 0) + 1);
  return { n: ids.length, others: [...by].map(([name, n]) => `${name} 님이 첨부한 증빙 ${n}개`).join(", ") };
}

export const FILES_CHANGED = "이 화면을 연 뒤에 증빙이 바뀌었습니다. 저장되지 않았으니 첨부한 증빙을 확인하고 다시 저장해 주세요.";
/** 저장하는 사람이 본 증빙(화면의 _files, fileKinds.filesSeen)과 지금 붙은 증빙이 같은가. 페이먼트를 잠근 뒤 부른다 */
export async function checkFilesSeen(payNum: number, seen: string, c: Db) {
  if (!sameVer(seen, filesSeen(await filesOfPayment(payNum, c)))) throw new StaleForm(FILES_CHANGED);
}

/* ───── 지우기 ───── */

/**
 * 지우는 차례는 늘 셋이다: ① 줄에 「열 수 없음」(purged_at)을 적는다 ② DB 연결을 놓은 뒤 내용을 지우고 그때(wiped_at)를 적는다
 * ③ 붙어 있지 않은 파일은 RESTORE_DAYS 일 뒤 줄도 지운다. 그때까지는 버킷이 지운 내용을 갖고 있어 줄(obj_key)로 되살릴 수 있다(docs/operations.md).
 * ①이 먼저라 지워진 증빙을 있는 것으로 보고 승인하는 틈이 없고(결재 지문에 「열 수 없음」이 들어간다: goneSql), 보관 공간이 느려도 연결을 붙잡지 않는다.
 * ② 는 시작할 때 purged_at 을 지금으로 미뤄, 실패하면 맨 뒤에 다시 선다: 못 지우는 파일 하나가 다른 파일을 막지 않는다.
 */
const LOOSE = "NOT EXISTS (SELECT 1 FROM app_payment_file L WHERE L.file_id = F.id)";
type Closed = { name: string; kind: string; by_name: string; last_pay: number | null; pro_num: number | null };
const CLOSED = "name, kind, by_name, last_pay, pro_num";
/** 앱이 스스로 지운 증빙도 변경 기록에 남긴다. 어디에도 붙은 적 없는 것(pro_num 이 빈 것: 올리다 만 것)은 남기지 않는다 */
const noteGone = async (f: Closed, why: string, c: Db) => {
  if (f.pro_num === null) return;
  // 0 = 전환 전 시험 자료(cutoverFiles). 그때의 번호는 지금 다른 자료의 것이라 적지 않는다
  const title = !Number(f.pro_num) ? "전환 전 시험 자료" : f.last_pay ? `P.NO ${f.last_pay}` : UNSAVED;
  await audit(SYSTEM, { kind: "payment", action: FILE_SWEEP_ACTION, num: f.last_pay, pro: Number(f.pro_num) || null, title, note: `${why}: ${fileSay(f)} (첨부한 사람 ${f.by_name})` }, c);
};

/** ① 붙어 있지 않은 파일. before 를 주면 그때보다 먼저 떨어진 것(저장 전 파일 포함), 없으면 아직 어디에도 붙지 못한 것만: 저장 전 칸에 이미 붙었으면 닫지 않는다. 돌려주는 값 = 이번에 닫은 파일 */
const closeLoose = (id: number, before?: string) =>
  tx(async (c) => {
    const f = await one<Closed>(`SELECT ${CLOSED} FROM app_file WHERE id = ? AND purged_at IS NULL${before ? " AND unlinked_at <= ?" : " AND draft_key IS NULL"} FOR UPDATE`, before ? [id, before] : [id], c);
    if (!f || (await one("SELECT 1 FROM app_payment_file WHERE file_id = ?", [id], c))) return undefined;
    await exec("UPDATE app_file SET purged_at = ?, draft_key = NULL, token = NULL WHERE id = ?", [nowKst(), id], c);
    if (before) await noteGone(f, `떨어진 지 ${UNLINKED_KEEP_DAYS}일이 지난 증빙의 열람 종료(곧 내용을 삭제함)`, c);
    return f;
  }, undefined, CLOSE_TX);

/** ① 보관 기간이 지난 파일. 승인과 겹치지 않게 그 페이먼트를 먼저 잠근다 */
const closeOld = (id: number, pay: number | null) =>
  tx(async (c) => {
    if (pay) await lockPayment(pay, c);
    const f = await one<Closed>(`SELECT ${CLOSED} FROM app_file WHERE id = ? AND purged_at IS NULL FOR UPDATE`, [id], c);
    if (!f) return undefined;
    await exec("UPDATE app_file SET purged_at = ? WHERE id = ?", [nowKst(), id], c);
    await noteGone(f, `보관 기간(${FILE_KEEP_YEARS}년)이 지난 증빙의 열람 종료(곧 내용을 삭제함)`, c);
    return f;
  }, undefined, CLOSE_TX);

/**
 * ② 내용을 지운다. 돌려주는 값 = 지웠는가.
 * 지우기 전에 purged_at 을 지금으로 바꿔 이 파일을 맡는다. 그사이 다른 서버가 맡았거나 되살렸으면(docs/operations.md) 지우지 않고,
 * 지운 뒤에도 내가 맡은 그대로일 때만 「지움」을 적는다. 되살리기는 purged_at 이 방금이면 기다려, 지우는 중인 파일을 붙이지 않는다.
 */
async function wipe(id: number): Promise<boolean> {
  const f = await one<{ obj_key: string; purged_at: string }>("SELECT obj_key, purged_at FROM app_file WHERE id = ? AND purged_at IS NOT NULL AND wiped_at IS NULL", [id]);
  if (!f) return false;
  const mine = nowKst();
  if (!(await exec("UPDATE app_file SET purged_at = ? WHERE id = ? AND purged_at = ? AND wiped_at IS NULL", [mine, id, f.purged_at])).affectedRows) return false;
  try {
    await removeFile(f.obj_key);
  } catch (e) {
    // purged_at 을 이미 지금으로 바꿔 두어 맨 뒤에 다시 선다
    logError("files", "첨부 파일 내용을 삭제하지 못함(다음 회차에 다시 시도)", e);
    return false;
  }
  return tx(async (c) => {
    if (!(await exec("UPDATE app_file SET wiped_at = ? WHERE id = ? AND purged_at = ? AND wiped_at IS NULL", [nowKst(), id, mine], c)).affectedRows) return false;
    const x = await one<Closed>(`SELECT ${CLOSED} FROM app_file WHERE id = ?`, [id], c);
    if (x) await noteGone(x, "증빙의 내용을 삭제함", c);
    return true;
  }, undefined, CLOSE_TX);
}

/** 한 번에 지우는 수 */
const PRUNE_AT_ONCE = 5;
/** 닫은 뒤 바로 지우지 못한 것은 이만큼 지나서 다시 한다. 보관함에 뒤늦게 저장되는 것(putFile 시간 초과)까지 기다린다 */
const WIPE_AFTER_MIN = 10;
/**
 * 지난 파일을 치운다(pruneSoon 으로 부른다). 돌려주는 값 = 내용을 지운 수.
 *   - 예전 인트라넷 자료 가져오기·전환으로 페이먼트가 없어져 떨어진 파일은 떨어진 때와 변경 기록을 적는다(직접 삭제는 deletePayment 가 적는다).
 *   - 떨어진 지 UNLINKED_KEEP_DAYS 일이 지난 파일을 지운다.
 *   - 올린 지 FILE_KEEP_YEARS 년이 지난 파일은 내용만 지운다. 이름은 페이먼트에 남아 「무엇이 있었는지」는 알 수 있다.
 */
export const pruneFiles = (): Promise<number> => withOnceSlot(async () => {
  // 전환·DB 되살리기 중에는 연결이 잠시 비어 보여 치우지 않고, 치우는 동안에는 전환이 시작되지 않게 저장 관문을 지난다.
  // 누가 저장한 것이 아니므로 직원은 적지 않는다: 적으면 화면만 연 직원이 「최근 저장한 사람」에 나와 전환 예약을 막는다
  const leave = await enterSave();
  if (!leave) return 0;
  try {
    return await pruneNow();
  } finally {
    await leave();
  }
});
async function pruneNow(): Promise<number> {
  const now = nowKst();
  const ago = async (n: number, unit: "DAY" | "MINUTE") => (await one<{ d: string }>(`SELECT DATE_FORMAT(DATE_SUB(?, INTERVAL ${n} ${unit}), '%Y-%m-%d %H:%i:%s') d`, [now]))!.d;
  const lost = await rows<{ id: number; name: string; kind: string; last_pay: number | null; pro_num: number | null }>(`SELECT F.id, F.name, F.kind, F.last_pay, F.pro_num FROM app_file F WHERE F.unlinked_at IS NULL AND ${LOOSE} LIMIT 500`);
  const byPay = new Map<number, typeof lost>();
  for (const f of lost) byPay.set(f.last_pay ?? 0, [...(byPay.get(f.last_pay ?? 0) ?? []), f]);
  for (const [num, list] of byPay)
    await tx(async (c) => {
      const names: string[] = [];
      // 두 서버가 함께 돌아도 기록은 한 번만
      for (const f of list)
        if ((await exec("UPDATE app_file SET unlinked_at = ? WHERE id = ? AND unlinked_at IS NULL", [now, f.id], c)).affectedRows) names.push(fileSay(f));
      if (!num || !names.length) return;
      await audit(SYSTEM, { kind: "payment", action: FILE_SWEEP_ACTION, num, pro: list[0].pro_num, title: `P.NO ${num}`, before: { [FILE_NAMES]: names.join(", ") }, note: `예전 인트라넷 자료 가져오기나 전환으로 페이먼트가 없어져 증빙 ${names.length}개가 떨어졌습니다. ${UNLINKED_KEEP_DAYS}일 뒤 삭제합니다.` }, c);
    }, undefined, CLOSE_TX);
  const before = await ago(UNLINKED_KEEP_DAYS, "DAY");
  const go = new Set<number>();
  // 앞서 내용까지 지우지 못한 것, 오래 미룬 것부터
  for (const { id } of await rows<{ id: number }>(`SELECT id FROM app_file WHERE wiped_at IS NULL AND purged_at <= ? ORDER BY purged_at LIMIT ${PRUNE_AT_ONCE}`, [await ago(WIPE_AFTER_MIN, "MINUTE")])) go.add(id);
  for (const { id } of await rows<{ id: number }>(
    `SELECT F.id FROM app_file F WHERE F.unlinked_at <= ? AND F.purged_at IS NULL AND ${LOOSE} ORDER BY F.unlinked_at LIMIT ${PRUNE_AT_ONCE}`, [before])) {
    if (await closeLoose(id, before)) go.add(id);
  }
  for (const f of await rows<{ id: number; pay_num: number | null }>(
    `SELECT F.id, L.pay_num FROM app_file F LEFT JOIN app_payment_file L ON L.file_id = F.id
     WHERE F.purged_at IS NULL AND ${expiredSql("F")} ORDER BY F.uploaded_at LIMIT ${PRUNE_AT_ONCE}`)) {
    if (await closeOld(f.id, f.pay_num)) go.add(f.id);
  }
  let n = 0;
  for (const id of go) if (await wipe(id)) n++;
  await exec(`DELETE F FROM app_file F WHERE F.wiped_at <= ? AND ${LOOSE}`, [await ago(RESTORE_DAYS, "DAY")]);
  return n;
}

/** 이 서버에서 다시 치우기까지 두는 시간 */
const PRUNE_EVERY = 30 * 60_000;
let pruned = -Infinity;
/**
 * 화면이 따로 보내는 요청(POST /files/prune) 안에서 끝까지 치운다. 응답을 보낸 뒤(after)로 미루지 않는다: 운영 서버(Cloud Run)는
 * 응답이 끝나면 CPU 를 멈춰, 치우다 만 채 서버가 꺼질 수 있다. 여러 명이 함께 열어도 서버마다 30분에 한 번
 */
export async function pruneSoon(at = Date.now()): Promise<boolean> {
  if (at - pruned < PRUNE_EVERY) return false;
  pruned = at;
  await pruneFiles().catch((e) => logError("files", "지난 첨부 파일을 삭제하지 못함", e));
  return true;
}
