/**
 * 쓰기 동작 전수 검사 (5차 검토 되풀이 막기). "use server" 파일이 내보내는 동작을 하나도 빼지 않고 아래 표에 적는다.
 * 새 동작을 더하면 표에 없어서 실패하고, 표에 적으면 그 종류의 규칙을 지키는지 본다.
 *  (가) 만드는 동작: 로그인 확인 바로 뒤에 한 번용 표를 견준다. 적은 값·잠김·겹침을 먼저 보면 이미 등록된 것을 다시 보냈을 뿐인데 거절한다
 *  (나) 고치기·지우기: 화면이 본 지문을 받는다. 지우기는 지우기에 맞는 말(STALE_DELETE)로 거절한다
 *  (다) 저장하지 않은 것을 완료 안내(msg)로 보내지 않는다: 적던 것을 저장된 줄 알고 버린다
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SRC = path.join(__dirname, "..", "src");
const read = (f: string) => fs.readFileSync(path.join(SRC, f), "utf8");
const files = (fs.readdirSync(SRC, { recursive: true }) as string[]).map((f) => f.split(path.sep).join("/")).filter((f) => /\.tsx?$/.test(f));

/** 만들기 / 고치기 / 지우기 / 켜고끄기(갈 상태를 보낸다) / 결재(본 내용을 견준다) / 그 밖(남의 자료를 덮지 않는 것) */
type Kind = "make" | "edit" | "make+edit" | "delete" | "toggle" | "approve" | "other";
const ACTIONS: Record<string, Kind> = {
  "projects/lineActions addQuoteLines": "make", "projects/lineActions addLineRow": "make", "projects/lineActions saveLinesBulk": "make+edit",
  "projects/lineActions saveLineRow": "edit", "projects/lineActions fixCompany": "edit", "projects/lineActions removeLine": "delete",
  "projects/lineActions moveLine": "other", // 순서만 바꾼다: 옆 항목(beside)을 보내 서버가 지금 자리에서 옮긴다
  "projects/actions saveProject": "make+edit", "projects/actions projectApprove": "approve", "projects/actions removeProject": "delete", "projects/actions copyProjectAction": "make",
  "projects/carryActions carryDecide": "edit",
  "payments/actions savePaymentAction": "make+edit", "payments/actions decidePayment": "approve", "payments/actions removePayment": "delete", "payments/actions savePayDue": "edit",
  "payments/actions notePaymentPrint": "other",
  "cards/actions saveCardUse": "make+edit", "cards/actions removeCardUse": "delete",
  "cards/master/actions saveCard": "make+edit", "cards/master/actions removeCard": "delete", "cards/master/actions toggleCard": "toggle",
  "partners/actions savePartner": "make+edit", "partners/actions removePartner": "delete", "partners/actions togglePartner": "toggle",
  "clients/actions saveClient": "make+edit", "clients/actions removeClient": "delete", "clients/actions registerClient": "make",
  "inbox/actions saveEvent": "make+edit", "inbox/actions removeEvent": "delete", "inbox/actions saveProjectMembers": "edit",
  "inbox/actions askOff": "other", // 저장하지 않는다: 휴일을 바꾸면 달라지는 일수를 알려 준다
  "ledger/actions addLedger": "make", "ledger/actions saveLedgerAll": "edit", "ledger/actions removeLedger": "delete",
  "reserve/actions saveBill": "make", "reserve/actions editBill": "edit", "reserve/actions removeBill": "delete", "reserve/actions saveReserve": "make+edit",
  "reserve/actions removeReserve": "delete", "reserve/actions saveUse": "make", "reserve/actions toggleUse": "toggle", "reserve/actions removeUse": "delete", "reserve/actions correctUse": "edit",
  "members/actions saveMember": "make+edit", "members/actions removeMember": "delete", "members/actions unlockLoginAction": "edit",
  "profile/actions saveProfile": "edit",
  "settings/actions saveSettingsAction": "edit", "settings/actions reserveMenuAction": "toggle", "settings/actions leaveMenuAction": "toggle",
  "leave/actions askLeave": "make", "leave/actions approveLeaveAction": "approve", "leave/actions rejectLeaveAction": "approve", "leave/actions cancelLeaveAction": "edit",
  "leave/actions saveStart": "edit", "leave/actions giveLeave": "other", // 확인한 부여(key)만, 이미 부여한 것은 건너뛴다
  "leave/actions askHire": "other", // 저장하지 않는다: 입사일을 바꾸면 달라지는 부여를 알려 준다
  "leave/actions saveStarts": "edit", "leave/actions giveMany": "other", // 여러 명의 시작 입력과 부여: 직원마다 saveStart·giveLeave 와 같은 확인을 한다
  "leave/actions addAdjust": "make", "leave/actions saveMemo": "edit",
  "settings/actions testMailAction": "other", // 메일만 보낸다
  "settings/actions renameTeamAction": "other", // 바꿀 이름(from)이 지금 목록에 있을 때만 바꾼다
  "settings/categories/actions addCate1": "make", "settings/categories/actions renameCate1Action": "edit", "settings/categories/actions removeCate1": "delete",
  "settings/categories/actions addCate2": "make", "settings/categories/actions saveCate2": "edit", "settings/categories/actions moveCate2Action": "other", /* 순서만: 넘어갈 이웃의 번호를 받아 두 번 와도 한 번만 옮긴다 */ "settings/categories/actions removeCate2": "delete", "settings/categories/actions toggleCate": "toggle",
  "settings/sync/actions requestCutoverAction": "other", "settings/sync/actions cancelCutoverAction": "other", "settings/sync/actions ackOldInputAction": "other", // 전환: 본 자료(dump_ref·seen·fp)를 견준다
  // 사용촉진: 두 번 발송은 유일 열쇠(직원·묶음·소멸일·차수)와 고른 줄의 지문(pick)이 막는다. 받음 확인·메일 다시 보내기는 남의 자료를 덮지 않는다
  "leave/promo/actions sendPaperAction": "other", "leave/promo/actions remailPaper": "other", "leave/promo/actions readPaperAction": "other",
  "leave/promo/actions saveCompanyDaysAction": "other", // 본 지문은 _pick 안에 있다
  "leave/promo/actions givePaperAction": "edit", "leave/promo/actions submitPlanAction": "edit", "leave/promo/actions checkPlanAction": "approve",
  "login/actions loginAction": "other", "login/actions logoutAction": "other",
};

/** 아직 규칙에 맞지 않는 것과 고치는 곳. 고쳐지면(합치면) 이 줄을 지우라고 실패한다: 예외가 남아 다시 어긋나는 것을 가리지 않게 */
const LATE_TOKEN: Record<string, string> = {};
const NO_VER: Record<string, string> = {};
const NOT_SAVED_MSG: Record<string, string> = {};

/** 내보낸 동작 → 본문 */
const bodies = new Map<string, string>();
for (const f of files) {
  const s = read(f);
  if (!/^\s*"use server";/.test(s)) continue;
  const name = f.replace(/^app\//, "").replace(/^\(app\)\//, "").replace(/\.tsx?$/, "");
  for (const m of s.matchAll(/^export (?:async function (\w+)|const (\w+)\s*=)/gm)) {
    const end = s.indexOf("\n}\n", m.index);
    bodies.set(`${name} ${m[1] ?? m[2]}`, s.slice(m.index, end < 0 ? undefined : end));
  }
}
/** 안쪽 함수로 넘기기만 하는 동작 */
const bodyOf = (k: string) => (k === "projects/carryActions carryDecide" ? read("app/(app)/projects/carryActions.ts") : bodies.get(k) ?? "");
const of = (...kinds: string[]) => Object.keys(ACTIONS).filter((k) => ACTIONS[k].split("+").some((x) => kinds.includes(x)));

/** 로그인 확인과 한 번용 표 사이에 거절하거나 옮기는 것이 있으면 늦은 것이다 */
export function tokenLate(body: string): boolean {
  const login = /await (?:requireUser|requireAdminTeam|requireMgmt|gate)\(\);/.exec(body);
  const token = /\b(?:firstTime|usedRow)\(/.exec(body);
  if (!login || !token) return true;
  // 표 줄 자체의 앞머리(if (!…)와 새로 만드는 때인지 가르는 조건은 세지 않는다
  const between = body.slice(login.index + login[0].length, token.index);
  return /\bthrow\b|\bredirect\(|projectFor\(|\b(?:text|intOf|money|amount|yearOf|nameOf|orderOf|billOf|reserveOf|read\w*|check\w*)\(/.test(between);
}
/** redirect(withMsg(…)) 하나하나. 괄호를 맞춰 자른다 */
export function msgRedirects(body: string): string[] {
  const out: string[] = [];
  for (const m of body.matchAll(/redirect\(withMsg\(/g)) {
    let depth = 0, i = m.index + "redirect".length;
    for (; i < body.length; i++) {
      if (body[i] === "(") depth++;
      else if (body[i] === ")" && --depth === 0) break;
    }
    out.push(body.slice(m.index, i + 1));
  }
  return out.filter((x) => !/"error"/.test(x));
}
const NOT_SAVED = /저장하지 않|저장되지 않|못했습니다|그사이|바뀌었습니다/;

describe("견적 항목 복사는 없다(사용자 결정 2027-01-01 「빼기」)", () => {
  it("항목 하나를 복사하는 동작과 단추가 다시 생기지 않는다. 항목을 베끼는 곳은 프로젝트 복사 하나다", () => {
    expect([...bodies.keys()].filter((k) => /^projects\/lineActions .*copy/i.test(k))).toEqual([]);
    expect(files.filter((f) => /\bcopyLines\(/.test(read(f))).sort()).toEqual(["lib/repo/lines.ts", "lib/repo/projects.ts"]);
    for (const f of ["components/LineOrder.tsx", "components/LineCells.tsx", "app/(app)/projects/[id]/lines/page.tsx"]) expect(read(f), f).not.toMatch(/복사/);
  });
});

describe("쓰기 동작 전수 검사", () => {
  it("모든 동작이 표에 있고, 없는 동작이 표에 남아 있지 않다", () => {
    expect([...bodies.keys()].sort()).toEqual(Object.keys(ACTIONS).sort());
  });
  it("(가) 만드는 동작은 로그인 확인 바로 뒤에 한 번용 표를 견준다", () => {
    expect(of("make").filter((k) => tokenLate(bodyOf(k))).sort()).toEqual(Object.keys(LATE_TOKEN).sort());
  });
  it("(가) 새 자료를 넣는 저장을 부르는 동작은 모두 만드는 동작으로 적혀 있다", () => {
    const makes = new Set(of("make"));
    expect([...bodies].filter(([k, b]) => /\b(?:insert|add|copy)[A-Z]\w*\(/.test(b.replace(/export async function \w+/, "")) && !makes.has(k)).map(([k]) => k)).toEqual([]);
  });
  it("(나) 고치기·지우기·결재는 화면이 본 지문을 받는다", () => {
    const seen = /"_ver"|"_seen"|"was"|`was_|"l_ver"|input\?\.ver|_carry_seen|readDue\(/;
    expect(of("edit", "delete", "approve").filter((k) => !seen.test(bodyOf(k))).sort()).toEqual(Object.keys(NO_VER).sort());
  });
  it("(나) 켜고끄기는 누를 때의 반대가 아니라 갈 상태를 보낸다", () => {
    expect(of("toggle").filter((k) => !/fd\.get\("(?:stop|on|state)"\) ===/.test(bodyOf(k)))).toEqual([]);
  });
  it("(나) 지문을 받는 지우기는 STALE_DELETE 로 거절한다", () => {
    const repo = ["members", "reserve", "lineLock", "cards", "masters", "payments", "projects", "calendar"].map((x) => read(`lib/repo/${x}.ts`)).join("\n");
    const bad = of("delete").filter((k) => !(k in NO_VER)).filter((k) => {
      const b = bodyOf(k);
      if (/STALE_DELETE/.test(b)) return false;
      // 지우는 함수가 함께 쓰는 잠금·지우기(deleteUnused, lockLineForEdit → holdLine)에 견주기를 맡겼으면 그 안을 본다
      const code = (fn: string) => {
        const at = repo.search(new RegExp(`(?:async function|const) ${fn}\\b`));
        return at < 0 ? "" : repo.slice(at, repo.slice(at).search(/\n(?:\}|  \}\);|\}\);)\n|\n(?=export )/) + at);
      };
      const reach = (s: string, left: number): boolean =>
        /STALE_DELETE/.test(s) || (left > 0 && [...s.matchAll(/\b(delete[A-Z]\w*|lockLineForEdit|holdLine)(?:<\w+>)?\(/g)].some((m) => reach(code(m[1]), left - 1)));
      return !reach(b, 3);
    });
    expect(bad).toEqual([]);
  });
  it("(다) 저장하지 않았다는 말을 완료 안내로 보내지 않는다", () => {
    expect([...bodies.keys()].filter((k) => msgRedirects(bodyOf(k)).some((x) => NOT_SAVED.test(x))).sort()).toEqual(Object.keys(NOT_SAVED_MSG).sort());
  });
  it("저장 뒤 로그인 잇기는 실패해도 저장 실패로 보이지 않는 길(resumeSession)만 쓴다", () => {
    expect(files.filter((f) => /\bstartSession\(/.test(read(f))).sort()).toEqual(["app/login/actions.ts", "lib/session.ts"]);
  });
  it("검사기 자체: 늦은 표와 완료 안내로 보낸 거절을 잡는다", () => {
    expect(tokenLate(`const me = await requireUser(); const v = text(fd, "a"); if (!(await firstTime(fd))) x();`)).toBe(true);
    expect(tokenLate(`const me = await requireUser(); const id = num(fd, "id"); if (!id && !(await firstTime(fd))) x(); throw 1`)).toBe(false);
    expect(tokenLate(`const me = await requireUser(); insertThing()`)).toBe(true);
    expect(msgRedirects(`redirect(withMsg(back, "그사이 (x) 바뀜")); redirect(withMsg(back, "아님", "error"));`)).toEqual([`redirect(withMsg(back, "그사이 (x) 바뀜"))`]);
  });
});
