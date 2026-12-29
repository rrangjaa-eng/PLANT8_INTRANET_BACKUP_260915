import { exec, one, pool, rows, tx, type Db } from "../db";
import { FormError, StaleForm } from "../form";
import { bulkProblem, offWhyText, sameVer, STALE_DELETE, STALE_SAVE, verOf, type OffWhy } from "../ver";
import { canFixCompany, isCardLine, lineEditable, projectLocked } from "../rules";
import type { Member } from "../roles";
import { getLine, LINE_DELETE_VER, LINE_VER, lineTitle, type Line, type LineRow, type LockedLine } from "./lines";
import { lockProjectLines } from "./lineOrder";
import { holdPartner } from "./masters";
import { paymentForLine } from "./payments";

/**
 * 카드 사용 내역과 짝이 끊긴 옛 카드 줄: 내역이 지워졌거나, 그 내역이 지금 다른 프로젝트에 붙어 있다(또는 아무 프로젝트에도 없다).
 * 법인카드 화면에서 고치고 지우는 것은 내역이 붙은 프로젝트의 줄뿐이라(cards.holdCardLines), 이런 줄은 견적 화면에서 경영관리가 지운다.
 */
export const isOrphanCardLine = async (line: Pick<LineRow, "card_num" | "pro_num" | "pay_status" | "quo_execute">, db: Db = pool(), hold = false): Promise<boolean> =>
  isCardLine(line) && !(line.card_num && (await one(`SELECT num FROM CARD_USED WHERE num = ? AND event_num = ?${hold ? " FOR SHARE" : ""}`, [line.card_num, line.pro_num], db)));

type ProjectState = Parameters<typeof lineEditable>[1];

/** 그사이 지워진 항목 */
export const GONE_LINE = "그사이 삭제된 항목입니다. 화면을 새로 불러와 확인해 주세요.";
/** 고칠 수 없는 항목(lineEditable 이 거짓)의 까닭 */
export const offWhy = (p: ProjectState, line: Parameters<typeof isCardLine>[0]): OffWhy => (projectLocked(p) ? "locked" : isCardLine(line) ? "card" : "stuck");
/** 항목 하나를 고치거나 지울 수 없다는 안내 */
export const offMsg = (p: ProjectState, line: Parameters<typeof isCardLine>[0], verb: "수정할" | "삭제할") => `${offWhyText(offWhy(p, line), p)} ${verb} 수 없습니다. 화면을 새로 불러와 확인해 주세요.`;

/**
 * 견적 줄을 고치거나 지우기 직전의 잠금·재확인. 줄을 바꾸는 쓰기(lines.updateLine·updateLineCells·deleteLine)는
 * 이 함수가 돌려준 잠근 줄(LockedLine)만 받는다: 타입이 강제하므로 이 확인을 건너뛴 쓰기는 만들 수 없다.
 * 화면에서 확인한 뒤 잠그기 전 사이에 프로젝트 승인이 나거나 페이먼트가 올라가거나 다른 사람이 고쳤으면 멈춘다.
 * 프로젝트 승인 상태도 화면에서 읽은 값이 아니라 여기서 잠가 다시 읽는다(예전엔 부른 쪽이 넘긴 값을 믿었다).
 * 차례는 db.ts 의 tx 주석. 페이먼트 등록도 같은 줄을 FOR UPDATE로 잠그므로 둘 중 하나만 먼저 끝난다.
 */
/**
 * opts.mayDropOrphanCard: 부른 사람이 「사용 내역과 짝이 끊긴 옛 카드 줄」(isOrphanCardLine)을 지울 권한이 있음(경영관리). 그 줄이 정말 그런 줄인지는
 * 여기서 잠근 줄의 카드 번호와 카드 사용 내역으로 다시 본다(예전엔 부른 쪽이 잠그기 전에 판단한 값을 믿었다).
 */
export async function lockLineForEdit(line: LineRow, c: Db, opts: LockOpts = {}): Promise<LockedLine> {
  const r = await holdLine(line, c, opts);
  if ("held" in r) return r.held;
  throw new StaleForm(r.msg);
}

/** seen: 화면을 열 때의 지문(verOf(l, LINE_DELETE_VER)). 지울 때는 꼭 받는다: 저장 앞에서 다시 읽은 것과만 견주면, 화면을 연 뒤 다른 사람이 고친 항목을 확인 없이 지운다 */
type LockOpts = { forDelete?: false; mayDropOrphanCard?: false } | { forDelete: true; seen: string; mayDropOrphanCard?: boolean };
/** 줄을 잠그고 고쳐도 되는지 본다. 안 되면 까닭을 돌려준다: 여러 줄을 함께 저장할 때는 하나에서 멈추지 않고 모두 모아 알려야 한다 */
async function holdLine(line: LineRow, c: Db, opts: LockOpts): Promise<{ held: LockedLine } | { why: "gone" | "stale" | OffWhy; msg: string; p?: ProjectState }> {
  const p = await one<ProjectState>("SELECT confirm_admin, confirm_ceo FROM fone_project WHERE pro_num = ? FOR UPDATE", [line.pro_num], c);
  if (!p) throw new StaleForm("그사이 삭제된 프로젝트입니다.");
  // 지울 때는 몇 번째 항목이었는지도 읽으므로(lineOrder.linePos) 프로젝트의 항목을 모두 번호 순으로 잠근다
  if (opts.forDelete) await lockProjectLines(line.pro_num, c);
  const now = await one<LineRow>("SELECT * FROM QUOTATION_LINE WHERE num = ? FOR UPDATE", [line.num], c);
  if (!now || now.pro_num !== line.pro_num) return { why: "gone", msg: GONE_LINE };
  const pay = (await paymentForLine(line.pro_num, line.num, c)) ?? null;
  // 카드 사용 내역과 짝이 끊긴 옛 카드 줄은 경영관리가 지운다(lineEditable 은 카드 줄을 늘 막는다). 그래도 잠긴 프로젝트는 안 된다
  const orphanCard =
    !!opts.mayDropOrphanCard &&
    (await isOrphanCardLine(now, c, true));
  if (orphanCard ? projectLocked(p) : !lineEditable(now, p, pay)) return { why: offWhy(p, now), msg: offMsg(p, now, opts.forDelete ? "삭제할" : "수정할"), p };
  if (opts.forDelete && pay) return { why: "stuck", msg: `그사이 페이먼트(P.NO ${pay.num})에 묶였습니다. 페이먼트를 먼저 삭제해 주세요.` };
  // 고칠 수 있는 줄인지 먼저 본 뒤에 지문을 본다: 승인요청도 지문(상태)을 바꾸므로, 지문을 먼저 보면 더는 고칠 수 없는 줄에 「다시 채웠으니 한 번 더 저장」이라고 알렸다(3차 검토 4)
  if (!sameVer(opts.forDelete ? opts.seen : verOf(line, LINE_VER), verOf(now, opts.forDelete ? LINE_DELETE_VER : LINE_VER))) return { why: "stale", msg: opts.forDelete ? STALE_DELETE : STALE_SAVE };
  return { held: now as LockedLine };
}

/**
 * 여러 줄을 한 트랜잭션에서 잠글 때는 이것만 쓴다: 줄 번호 순으로 잠근다.
 * 화면에 보이는 순서로 잠그면, 같은 줄을 번호 순으로 잠그는 페이먼트 저장(payments.lockLines)과 서로 상대가 쥔 줄을 기다리다
 * 교착이 났다. 돌려주는 값은 줄 번호 → 잠가 읽은 줄.
 * 못 고치는 줄이 있으면 전부 확인한 뒤 모아서 알린다(ver.bulkProblem): 첫 줄에서 멈추면 함께 지워진 다른 줄에 적은 내용이 말없이 사라진다(2차 검토 12).
 * more: 이 줄들 말고 함께 보낸 것(새 항목)이 있는가. 안내 글(ver.bulkProblem 의 rest)이 본다.
 */
export async function lockLinesForEdit(lines: LineRow[], c: Db, more = false): Promise<Map<number, LockedLine>> {
  const held = new Map<number, LockedLine>();
  // 줄을 모두 잠근 뒤에 페이먼트를 본다: 잠그지 않는 첫 조회가 그 순간의 모습을 고정하므로(REPEATABLE READ), 줄마다 잠그고 보기를 되풀이하면
  // 둘째 줄부터는 그사이 묶인 페이먼트를 보지 못한다. 줄을 묶는 쪽도 그 줄을 잠그므로 다 잠근 뒤에는 바뀌지 않는다
  if (lines.length)
    await rows(`SELECT num FROM QUOTATION_LINE WHERE num IN (${lines.map(() => "?").join(", ")}) ORDER BY num FOR UPDATE`, lines.map((l) => l.num), c);
  const off = { gone: [] as string[], locked: [] as string[], card: [] as string[], stuck: [] as string[], stale: [] as string[] };
  let p: ProjectState | undefined; // 못 고치게 된 항목의 프로젝트(잠가 읽은 승인 상태). 한 번에 저장하는 줄은 모두 한 프로젝트다
  for (const line of [...lines].sort((a, b) => Number(a.num) - Number(b.num))) {
    const r = await holdLine(line, c, {});
    if ("held" in r) held.set(Number(line.num), r.held);
    else {
      off[r.why].push(`「${lineTitle(line)}」`);
      p ??= r.p;
    }
  }
  const problem = bulkProblem({ ...off, bad: [], rest: more || held.size > 0, p });
  if (problem) throw new FormError(problem);
  return held;
}

/**
 * 승인이 끝난 프로젝트의 줄에서 경영관리가 업체명만 고친다. 프로젝트·줄을 잠근 한 트랜잭션에서
 * 승인 상태·줄 상태·페이먼트 여부·화면에서 본 업체명(was)을 다시 보고 고친다.
 * 결과: "ok" 고침, "changed" 그사이 다른 사람이 업체명을 고침. 고칠 수 없는 줄이면 FormError.
 */
export async function fixLineCompany(
  me: Member, proNum: number, num: number, was: string, company: string,
  /** 같은 트랜잭션 안에서 함께 할 일(변경 기록). before: 잠근 뒤 읽은 고치기 전 항목(고친 뒤를 읽는 getLine 과 같은 칸이어야 바뀐 칸만 기록된다) */
  alsoDo?: (c: Db, before: Line) => Promise<void>,
): Promise<"ok" | "changed"> {
  return tx(async (c) => {
    const p = await one<ProjectState>("SELECT confirm_admin, confirm_ceo FROM fone_project WHERE pro_num = ? FOR UPDATE", [proNum], c);
    const line = await one<LineRow>("SELECT * FROM QUOTATION_LINE WHERE num = ? FOR UPDATE", [num], c);
    if (!p || !line || line.pro_num !== proNum) throw new StaleForm(GONE_LINE);
    if (!projectLocked(p)) throw new FormError("그사이 승인이 해제된 프로젝트입니다. 항목의 「수정」 단추로 저장해 주세요.");
    if (!canFixCompany(me, line, p) || (await paymentForLine(proNum, num, c)))
      throw new FormError("승인이 끝난 프로젝트의 업체명은 아직 페이먼트를 올리지 않은 항목에서만 관리팀·대표가 수정할 수 있습니다.");
    if ((line.quo_company ?? "").trim() !== was.trim()) return "changed";
    await holdPartner(company, c, line.quo_company);
    const before = (await getLine(num, c))!;
    await exec("UPDATE QUOTATION_LINE SET quo_company = ?, writeID = ? WHERE num = ?", [company, me.neo_id, num], c);
    if (alsoDo) await alsoDo(c, before);
    return "ok";
  });
}

