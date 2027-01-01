"use server";
import { yearInRange } from "@/lib/dates";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { all, backOf, FormError, idOf, intOf, num, qs, str, text, withMsg } from "@/lib/form";
import { firstTime, run } from "@/lib/action";
import { keepResult } from "@/lib/once";
import { tx, type Db } from "@/lib/db";
import { isAdminTeam, type Member } from "@/lib/roles";
import { audit, ledgerNote } from "@/lib/audit";
import { deleteLedger, getLedger, LEDGER_NEW, ledgerTitles, LedgerClash, ledgerSig, lockLedger, saveLedger, type LedgerValue } from "@/lib/repo/ledger";
import { STALE_DELETE, STALE_SAVE } from "@/lib/ver";
import { MAX_LEDGER } from "@/lib/money";

const MAX = MAX_LEDGER;

async function gate(): Promise<Member> {
  const me = await requireUser();
  if (!isAdminTeam(me)) throw new FormError("회계 원장 금액은 관리팀만 입력할 수 있습니다.");
  return me;
}

function yearOf(fd: FormData): number {
  const y = num(fd, "year");
  if (!yearInRange(y)) throw new FormError("연도를 다시 선택해 주세요.");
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

const needAmount = (label: string) => `${label}: 회계 원장 매출이나 비용을 입력해 주세요. 입력해 둔 금액을 모두 삭제하려면 그 프로젝트의 휴지통을 누릅니다.`;

/**
 * 한 줄 저장. 잠그고 다시 확인한다(repo/ledger.lockLedger):
 * was = 화면이 처음 보여 준 값의 지문(ledgerSig). 아직 입력하지 않은 줄은 LEDGER_NEW 다(그사이 다른 사람이 같은 프로젝트를 넣었으면 덮지 않는다)
 */
async function saveOne(me: Member, year: number, proNum: number, v: LedgerValue, label: string, db: Db, was: string, stale?: string): Promise<boolean> {
  if (v.sales === null && v.cost === null)
    throw new FormError(needAmount(label));
  // 프로젝트가 있는지와 행사명은 잠근 뒤의 것만 쓴다
  const { before, title } = await lockLedger(year, proNum, was, label, db, stale, v);
  if (ledgerSig(before) === ledgerSig(v)) return false;
  await saveLedger(year, proNum, v, me, db);
  await audit(me, {
    kind: "project", action: before ? "수정" : "추가", num: proNum, pro: proNum, title,
    before: shown(before), after: shown(v), note: ledgerNote(year),
  }, db);
  return true;
}

/** 넣기가 늦었을 때: 그 줄은 찾기 결과에서 빠져 적은 금액을 되채울 칸이 없다 */
const ADDED_FIRST = "이미 대조표에 추가된 프로젝트입니다. 지금 입력한 금액은 저장되지 않았습니다. 대조표에 있는 금액을 확인하고 다르면 대조표에서 수정해 주세요.";

/** 대조표에 프로젝트 넣기 (찾기 결과의 한 줄) */
export async function addLedger(fd: FormData) {
  return run(fd, async () => {
    const me = await gate();
    // 「넣기」가 두 번 전송돼도 한 번만 넣는다
    const back = backOf(fd, "/ledger" + qs({ year: num(fd, "year") }));
    if (!(await firstTime(fd))) redirect(withMsg(back, "이미 추가했습니다."));
    const year = yearOf(fd);
    const proNum = num(fd, "pro_num");
    const v = { sales: amount(fd.get("sales"), "회계 원장 매출"), cost: amount(fd.get("cost"), "회계 원장 비용"), memo: text(fd, "memo", 300, "비용 메모") };
    const said = await tx(async (c) => {
      await saveOne(me, year, proNum, v, "추가하려는 프로젝트", c, LEDGER_NEW, ADDED_FIRST);
      return keepResult("대조표에 추가했습니다.", back);
    });
    redirect(withMsg(back, said));
  }, "/ledger");
}

/** 겹친 줄 안내: 없어진 줄(되채울 칸이 없음)과 값이 바뀐 줄(되채움)을 나눠 행사명으로 */
function clashMsg(clash: LedgerClash[]): string {
  const names = (kind: LedgerClash["kind"]) => clash.filter((x) => x.kind === kind).map((x) => `「${x.title}」`).join(", ");
  const gone = names("gone"), stale = names("stale");
  return [
    gone && `${gone}: 그사이 대조표에서 제외되었거나 프로젝트가 삭제되었습니다. 그 항목에 입력한 내용은 저장되지 않습니다.`,
    stale ? `${stale}: ${STALE_SAVE}` : "아직 아무것도 저장하지 않았습니다. 나머지 프로젝트는 입력한 내용을 다시 채웠습니다. 확인하고 한 번 더 저장해 주세요.",
  ].filter(Boolean).join(" ");
}

/**
 * 대조표 표 전체 저장. 내가 이 화면에서 고친 줄만 저장한다(손대지 않은 줄은 그사이 다른 사람이 고친 값을 덮지 않는다).
 * 한 묶음으로 저장해 중간에 실패하면 아무 줄도 저장되지 않는다.
 */
export async function saveLedgerAll(fd: FormData) {
  return run(fd, async () => {
    const me = await gate();
    const year = yearOf(fd);
    const back = backOf(fd, "/ledger" + qs({ year }));
    const nums = [...new Set(all(fd, "pro").map(idOf).filter((n) => n > 0))];
    if (!nums.length) redirect(withMsg(back, "저장할 프로젝트가 없습니다."));
    // 표가 길어 몇 번째인지로는 찾기 어려우므로 행사명으로 알린다
    const titles = await ledgerTitles(nums);
    const nameOf = (n: number) => `「${titles.get(n) ?? "삭제된 프로젝트"}」`;
    // 먼저 모두 읽어 잘못 적은 칸이 있으면 아무것도 저장하지 않는다
    const vals = nums.map((n) => ({
      n,
      v: { sales: amount(fd.get(`sales_${n}`), `${nameOf(n)} 회계 원장 매출`), cost: amount(fd.get(`cost_${n}`), `${nameOf(n)} 회계 원장 비용`), memo: text(fd, `memo_${n}`, 300, `${nameOf(n)} 비용 메모`) },
      label: nameOf(n),
    }));
    // 지문(was_번호)이 없는 줄은 받지 않는다: 예전엔 지문이 없으면 견주지 않고 덮었다 (ver.sameVer 와 같은 규칙)
    const wasOf = (n: number) => str(fd, `was_${n}`, 40);
    for (const x of vals) if (!wasOf(x.n)) throw new FormError(`${x.label}: 화면 정보가 누락되어 저장하지 않았습니다. 화면을 새로 불러와 다시 입력해 주세요.`);
    // 아직 입력하지 않은 줄을 그대로 둔 것은 고친 줄이 아니다
    const untouched = (x: (typeof vals)[number]) => wasOf(x.n) === LEDGER_NEW && x.v.sales === null && x.v.cost === null && !x.v.memo;
    const mine = vals.filter((x) => wasOf(x.n) !== ledgerSig(x.v) && !untouched(x));
    for (const x of mine) if (x.v.sales === null && x.v.cost === null) throw new FormError(needAmount(x.label));
    if (!mine.length) redirect(withMsg(back, "바뀐 내용이 없습니다."));
    const changed = await tx(async (c) => {
      let n = 0;
      // 겹친 줄은 모두 모아 한 번에 알린다: 첫 줄에서 멈추면 고쳐 다시 눌러도 다음 줄에서 또 막힌다
      const clash: LedgerClash[] = [];
      for (const x of [...mine].sort((a, b) => a.n - b.n)) {
        try {
          if (await saveOne(me, year, x.n, x.v, x.label, c, wasOf(x.n))) n++;
        } catch (e) {
          if (!(e instanceof LedgerClash)) throw e;
          clash.push(e);
        }
      }
      if (clash.length) throw new FormError(clashMsg(clash));
      return n;
    });
    redirect(withMsg(back, changed ? `저장했습니다. (바뀐 프로젝트 ${changed}건)` : "이미 저장되어 있습니다."));
  }, "/ledger");
}

/** 대조표에서 빼기 (적어 둔 회계 원장 금액만 지운다. 프로젝트 기록은 그대로) */
export async function removeLedger(fd: FormData) {
  return run(fd, async () => {
    const me = await gate();
    const year = yearOf(fd);
    const proNum = num(fd, "pro_num");
    const back = backOf(fd, "/ledger" + qs({ year }));
    if (!(await getLedger(year, proNum))) redirect(withMsg(back, "회계 원장 금액이 이미 삭제된 프로젝트입니다."));
    // 잠그고 다시 확인: 화면을 연 뒤 그 줄이 고쳐졌으면 빼지 않는다. 빼기와 변경 기록은 한 트랜잭션
    const own = await tx(async (c) => {
      const { before, title, own } = await lockLedger(year, proNum, str(fd, "was", 40), "삭제할 프로젝트", c, STALE_DELETE);
      await deleteLedger(year, proNum, c);
      await audit(me, { kind: "project", action: "수정", num: proNum, pro: proNum, title, before: shown(before), after: shown(undefined), note: `${ledgerNote(year)}에서 ${own ? "금액 삭제" : "제외"} (프로젝트 기록은 그대로)` }, c);
      return own;
    });
    redirect(withMsg(back, `${own ? "회계 원장 금액을 삭제했습니다." : "대조표에서 제외했습니다."} 프로젝트 기록은 그대로입니다.`));
  }, "/ledger");
}
