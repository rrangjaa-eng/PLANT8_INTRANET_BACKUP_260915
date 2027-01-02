import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 로그인해야 보는 화면((app) 아래 모든 page.tsx)과 서버 동작("use server" 파일의 export async function)은
 * 저마다 스스로 로그인·권한을 확인해야 한다. 화면 틀(layout)의 확인이나 숨긴 단추만 믿으면 자료가 나가거나 요청이 통한다
 * (실제로 업체 등록·클라이언트 등록 화면에서 계좌번호가 나간 적이 있다).
 *
 * 확인 함수 글자가 「있는지」만 보면 주석 속 글자로도 통과하고, 관리팀 전용 동작에 requireUser 만 남겨도 통과했다.
 * 그래서 주석을 뺀 코드에서 읽고, 화면·동작마다 「필요한 권한」 표와 견준다. 새 화면·동작을 만들거나 권한을 바꾸면 이 표도 고친다.
 *   User: 로그인한 직원 누구나(권한은 업무 규칙이 따로 본다) · Mgmt: 경영관리(관리팀·대표) · AdminTeam: 관리팀 계정만
 *   AdminTeam(안에서): 로그인 확인 뒤 같은 동작 안에서 관리팀이 아니면 오류 문구로 막는다(입력 칸 아래 안내를 보이려고)
 */
type Level = "User" | "Mgmt" | "AdminTeam" | "AdminTeam(안에서)" | "User(401)" | "User(307)";

const PAGES: Record<string, Level> = {
  "[...missing]": "User",
  denied: "User",
  "cards/[num]/edit": "User",
  "cards/master": "Mgmt",
  "cards/new": "User",
  cards: "User",
  clients: "User",
  inbox: "User",
  ledger: "Mgmt",
  members: "AdminTeam",
  partners: "User",
  payments: "User",
  "payments/request": "User",
  profile: "User", // 자기 것 보기는 모두, 고치기(saveProfile)는 관리팀(12-28 결정)
  "projects/[id]/edit": "User",
  "projects/[id]/lines": "User",
  "projects/[id]/preview": "User",
  "projects/[id]/quotation": "User",
  "projects/carry": "AdminTeam",
  "projects/new": "User",
  projects: "User",
  reserve: "User", // 리저브: 1단계는 모두 보기, 적기는 관리팀(12-24 결정)
  "reserve/new": "AdminTeam",
  "reserve/bill/[id]": "User",
  "reserve/[id]": "User",
  leave: "User",
  "leave/[id]": "User", // 본인·같은 팀 팀장·관리팀·대표만(seesLeave)
  "leave/members": "Mgmt",
  "leave/members/[no]": "Mgmt",
  "leave/all": "Mgmt",
  "leave/promo": "AdminTeam",
  "leave/papers/[id]": "User", // 받은 본인과 관리팀만(seesPaper)
  search: "User", // 전체 찾기: 볼 수 있는 자료만(목록 함수의 열람 범위)
  "settings/audit": "AdminTeam",
  "settings/categories": "AdminTeam",
  settings: "AdminTeam",
  "settings/sync": "AdminTeam",
  "settings/sync/after-cutover": "AdminTeam",
};

/** 내려받기 등 화면 밖 주소(route.ts)의 동작(GET·POST …)도 화면과 같이 스스로 막아야 한다. 로그인 없이 여는 주소는 아래 OPEN 에 까닭과 함께 적은 것뿐이다(막지 않으면 null 이 되어 이 표와 어긋난다) */
const ROUTES: Record<string, Level> = {
  "inbox/count GET": "User",
  "settings/sync/after-cutover/csv GET": "AdminTeam",
  "settings/sync/status GET": "AdminTeam",
  "settings/sync/wipe/csv GET": "AdminTeam", // 업체 계좌와 연차가 들어 있다
  "files GET": "User", // 볼 수 있는 페이먼트인지·올릴 수 있는지는 repo/paymentFiles(tests/payment-files.test.ts)
  "files POST": "User",
  "files DELETE": "User", // 자기 올리기 번호만 취소한다
  "files/prune POST": "User", // 보관 기간이 지난 것만 치운다. 무엇을 지울지는 고를 수 없다
  "files/[id] GET": "User",
  "files/[id] PATCH": "User",
  "files/[id] DELETE": "User",
  "projects/[id]/files GET": "User",
  "browser-error POST": "User(401)", // 오류 이름·번호·주소만 적는다(lib/browserError)
  "projects/xlsx GET": "User", // 프로젝트 목록을 엑셀로: 볼 수 있는 자료만(목록 함수의 열람 범위)
  "payments/xlsx GET": "Mgmt", // 이체할 계좌번호가 모두 들어 있다
  "partners/names GET": "User", // 업체명 칸의 고르기 목록(이름만)
  "partners/names POST": "User", // 보낸 이름 가운데 업체 등록에 없는 것
  "site-notes GET": "User(401)",
  "manual GET": "User(307)",
  "manual/[guide] GET": "User(307)", // 누구에게 보이는지는 lib/manuals(tests/member-records.test.ts)
};

/** 로그인 없이 여는 주소와 까닭. 여기 적은 것만 허락한다. 화면마다 보이는 자료가 아니라 로그인 전에 꼭 필요한 것만 */
const OPEN: Record<string, string> = {
  "../logo GET": "회사 로고: 로그인 화면에 보인다. 지금 쓰는 이미지 하나(app_logo)만 내준다",
};

const ACTIONS: Record<string, Level> = {
  "cards/actions saveCardUse": "User",
  "cards/actions removeCardUse": "User",
  "cards/master/actions saveCard": "Mgmt",
  "cards/master/actions removeCard": "Mgmt",
  "cards/master/actions toggleCard": "Mgmt",
  "clients/actions saveClient": "User",
  "clients/actions registerClient": "User",
  "clients/actions removeClient": "User",
  "ledger/actions addLedger": "AdminTeam(안에서)",
  "ledger/actions saveLedgerAll": "AdminTeam(안에서)",
  "ledger/actions removeLedger": "AdminTeam(안에서)",
  "members/actions saveMember": "AdminTeam",
  "members/actions removeMember": "AdminTeam",
  "members/actions unlockLoginAction": "AdminTeam",
  "partners/actions savePartner": "User",
  "partners/actions removePartner": "User",
  "partners/actions togglePartner": "User",
  "payments/actions savePaymentAction": "User",
  "payments/actions decidePayment": "User",
  "payments/actions removePayment": "User",
  "payments/actions notePaymentPrint": "User", // 인쇄 열람 기록(볼 수 있는 페이먼트만)
  "payments/actions savePayDue": "AdminTeam(안에서)", // 지급예정일은 관리팀만
  "profile/actions saveProfile": "AdminTeam",
  "projects/actions saveProject": "User",
  "projects/actions projectApprove": "User",
  "projects/actions removeProject": "User",
  "projects/actions copyProjectAction": "User",
  "projects/carryActions carryDecide": "AdminTeam(안에서)",
  "projects/lineActions addQuoteLines": "User",
  "projects/lineActions addLineRow": "User",
  "projects/lineActions saveLinesBulk": "User",
  "projects/lineActions saveLineRow": "User",
  "projects/lineActions moveLine": "User",
  "projects/lineActions fixCompany": "User",
  "projects/lineActions removeLine": "User",
  "inbox/actions saveEvent": "User", // 종류·팀 권한은 lib/calendarRules.ts 를 repo/calendar 가 잠근 뒤 본다(tests/calendar.test.ts)
  "inbox/actions removeEvent": "User",
  "inbox/actions askOff": "User", // 휴일을 다루는 관리팀에게만 바뀌는 신청을 알려 준다(repo/calendar.previewOff)
  "inbox/actions saveProjectMembers": "User", // 그 프로젝트를 수정할 수 있는 사람인지는 repo/calendar 가 잠근 뒤 본다(tests/event-extra.test.ts)
  "reserve/actions saveBill": "AdminTeam",
  "reserve/actions editBill": "AdminTeam",
  "reserve/actions removeBill": "AdminTeam",
  "reserve/actions saveReserve": "AdminTeam",
  "reserve/actions removeReserve": "AdminTeam",
  "reserve/actions saveUse": "AdminTeam",
  "reserve/actions toggleUse": "AdminTeam",
  "reserve/actions removeUse": "AdminTeam",
  "reserve/actions correctUse": "AdminTeam",
  "settings/actions saveSettingsAction": "AdminTeam",
  "settings/actions reserveMenuAction": "AdminTeam",
  "settings/actions leaveMenuAction": "AdminTeam",
  "leave/actions askLeave": "User",
  "leave/actions approveLeaveAction": "User",
  "leave/actions rejectLeaveAction": "User",
  "leave/actions cancelLeaveAction": "User",
  "leave/actions saveStart": "AdminTeam",
  "leave/actions askHire": "AdminTeam",
  "leave/actions saveStarts": "AdminTeam",
  "leave/actions giveMany": "AdminTeam",
  "leave/actions giveLeave": "AdminTeam",
  "leave/actions addAdjust": "AdminTeam",
  "leave/actions saveMemo": "AdminTeam",
  "leave/promo/actions sendPaperAction": "AdminTeam",
  "leave/promo/actions remailPaper": "AdminTeam",
  "leave/promo/actions saveCompanyDaysAction": "AdminTeam",
  "leave/promo/actions givePaperAction": "AdminTeam",
  "leave/promo/actions checkPlanAction": "AdminTeam",
  "leave/promo/actions readPaperAction": "User",
  "leave/promo/actions submitPlanAction": "User",
  "settings/actions testMailAction": "AdminTeam",
  "settings/actions renameTeamAction": "AdminTeam",
  "settings/categories/actions addCate1": "AdminTeam",
  "settings/categories/actions renameCate1Action": "AdminTeam",
  "settings/categories/actions removeCate1": "AdminTeam",
  "settings/categories/actions addCate2": "AdminTeam",
  "settings/categories/actions saveCate2": "AdminTeam",
  "settings/categories/actions moveCate2Action": "AdminTeam",
  "settings/categories/actions removeCate2": "AdminTeam",
  "settings/categories/actions toggleCate": "AdminTeam",
  "settings/sync/actions requestCutoverAction": "AdminTeam",
  "settings/sync/actions cancelCutoverAction": "AdminTeam",
  "settings/sync/actions ackOldInputAction": "AdminTeam",
};

const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
/** 주석을 뺀 코드 (글자 안의 // 는 남긴다: 앞이 : " ' ` 이면 주석으로 보지 않음) */
const code = (f: string) => fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
/** 본문이 어떤 권한으로 막는가. helpers: 같은 파일의 확인 도우미(이름 → 본문) */
function levelOf(body: string, helpers: Record<string, string> = {}): Level | null {
  const bodies = [body, ...Object.entries(helpers).filter(([h]) => new RegExp(`(await|return) ${h}\\(`).test(body)).map(([, b]) => b)];
  const all = bodies.join("\n");
  // 바꾸는 요청의 감싸개(fileHttp.change)는 저장 관문 안에서 requireUser 를 부르고 그 직원을 넘긴다
  if (/^  return change\(req, async \(me\)/m.test(all)) return /await require\w+\(\)/.test(all) ? null : "User";
  const req = [...all.matchAll(/(?:await|return) require(User|Mgmt|AdminTeam)\(\)/g)].map((m) => m[1] as "User" | "Mgmt" | "AdminTeam");
  // 화면이 아니라 화면 코드가 부르는 주소: 로그인 화면으로 넘기지 않고 401 로 답한다
  if (/if \(!\(await currentUser\(\)\)\) return Response\.json\(\{\}, \{ status: 401/.test(all)) return "User(401)";
  // 새 탭으로 여는 주소(안내 문서): 공통 도우미 manualLogin 이 로그인 화면으로 보낸다
  if (/^  const me = await currentUser\(\);\n  (if \(!me\) return manualLogin\((?:"|href\))|return me \? [^:\n]+ : manualLogin\(")/m.test(all)) return "User(307)";
  if (!req.length) return null;
  if (req.includes("AdminTeam")) return "AdminTeam";
  if (req.includes("Mgmt")) return "Mgmt";
  return /if \(!isAdminTeam\(me\)\) throw /.test(all) ? "AdminTeam(안에서)" : "User";
}

describe("화면마다 로그인·권한 확인", () => {
  const base = path.join("src", "app", "(app)");
  const pages = walk(base).filter((f) => path.basename(f) === "page.tsx");
  const got = Object.fromEntries(pages.map((f) => [path.relative(base, path.dirname(f)).split(path.sep).join("/") || ".", levelOf(code(f))]));
  it("모든 화면이 표에 있고 표의 권한으로 막는다", () => {
    expect(pages.length).toBeGreaterThan(10);
    expect(got).toEqual(PAGES);
  });
});

describe("서버 동작마다 로그인·권한 확인", () => {
  // 이름이 actions.ts 가 아니어도(lineActions·carryActions 등) "use server" 파일이면 모두 본다
  // 로그인 화면의 동작(로그인·로그아웃)은 로그인 전에 부르는 것이라 뺀다
  const base = path.join("src", "app", "(app)");
  const files = walk("src/app").filter((f) => !f.startsWith(path.join("src/app", "login")) && /\.tsx?$/.test(f) && /^\s*["']use server["']/.test(code(f)));
  const got: Record<string, Level | null> = {};
  for (const f of files) {
    const parts = code(f).split(/^(?=(?:export )?async function )/m);
    const helpers = Object.fromEntries(parts.filter((x) => x.startsWith("async function ")).map((x) => [x.match(/^async function (\w+)/)![1], x]));
    const name = path.relative(base, f).replace(/\.tsx?$/, "").split(path.sep).join("/");
    for (const body of parts.filter((x) => x.startsWith("export async function "))) got[`${name} ${body.match(/^export async function (\w+)/)![1]}`] = levelOf(body, helpers);
  }
  it("모든 동작이 표에 있고 표의 권한으로 막는다", () => {
    expect(Object.keys(got).length).toBeGreaterThan(30);
    expect(got).toEqual(ACTIONS);
  });
  it("주석 속 확인 글자는 확인으로 치지 않는다", () => {
    expect(levelOf("export async function x() {\n  // await requireUser()\n}".replace(/(^|[^:"'`])\/\/.*$/gm, "$1"))).toBeNull();
    expect(levelOf("export async function x() {\n  const me = await requireUser();\n  if (!isAdminTeam(me)) throw new FormError('x');\n}")).toBe("AdminTeam(안에서)");
  });
});

describe("내려받기 주소(route.ts)마다 로그인·권한 확인", () => {
  const base = path.join("src", "app", "(app)");
  const got: Record<string, Level | null> = {};
  for (const f of walk("src/app").filter((f) => path.basename(f) === "route.ts")) {
    const name = path.relative(base, path.dirname(f)).split(path.sep).join("/");
    for (const body of code(f).split(/^(?=export async function )/m).filter((x) => x.startsWith("export async function ")))
      got[`${name} ${body.match(/^export async function (\w+)/)![1]}`] = levelOf(body);
  }
  it("모든 주소가 표에 있고 표의 권한으로 막는다", () => {
    expect(got).toEqual({ ...ROUTES, ...Object.fromEntries(Object.keys(OPEN).map((k) => [k, null])) });
  });
  it("안내 문서 주소는 로그인을 가장 먼저 확인하고, manualLogin 은 로그인 화면으로 보낸다", () => {
    expect(fs.readFileSync("src/lib/manualFile.ts", "utf8")).toMatch(/manualAway = \(to: string\) => new Response\(null, \{ status: 307, headers: \{ Location: to,[\s\S]*manualLogin = \(href: string\) => manualAway\(`\/login\?next=/);
    expect(levelOf('export async function GET() {\n  const me = await currentUser();\n  if (!me) return manualLogin("/manual");\n}')).toBe("User(307)");
    expect(levelOf('export async function GET() {\n  const me = await currentUser();\n  if (x) return manualPdf(m);\n  if (!me) return manualLogin("/manual");\n}')).toBeNull();
  });
  it("증빙을 바꾸는 주소는 저장 관문 안에서 직원을 확인한다: 밖에서 하면 올리는 사이 막힌 직원의 것도 저장된다", () => {
    expect(fs.readFileSync("src/lib/fileHttp.ts", "utf8")).toMatch(/reply\(\[\], async \(\) => fn\(await requireUser\(\)\)\)/);
    expect(levelOf("export async function POST(req) {\n  return change(req, async (me) => 1);\n}")).toBe("User");
    expect(levelOf("export async function POST(req) {\n  const me = await requireUser();\n  return change(req, async (me) => 1);\n}")).toBeNull();
  });
});
