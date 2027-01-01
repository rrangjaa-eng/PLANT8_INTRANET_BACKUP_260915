/**
 * 화면의 폼·고르는 칸이 모두 같은 규칙을 지키는가(결정 2026-12-28 동시-12). 화면마다 따로 고치면 새로 만든 폼 하나가 빠진다.
 * 새 폼·새 고르는 칸이 규칙을 빠뜨리면 여기서 실패한다. 예외에는 까닭을 적고, 쓰지 않게 된 예외도 실패한다.
 */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const src = (p: string) => readFileSync(p, "utf8");
const files = (readdirSync("src", { recursive: true }) as string[]).filter((f) => f.endsWith(".tsx")).map((f) => `src/${f}`).sort();
const tsx = new Map(files.map((f) => [f, src(f)]));

/** 여는 태그의 끝(중괄호 밖의 >) */
function openEnd(s: string, at: number): number {
  let deep = 0;
  for (let i = at; i < s.length; i++) {
    if (s[i] === "{") deep++;
    else if (s[i] === "}") deep--;
    else if (s[i] === ">" && !deep) return i;
  }
  return s.length;
}
type Tag = { file: string; open: string; body: string };
function tags(name: string, close = `</${name}>`): Tag[] {
  return [...tsx].flatMap(([file, s]) => [...s.matchAll(new RegExp(`<${name}(?=[\\s>])`, "g"))].flatMap((m) => {
    const end = openEnd(s, m.index);
    const shut = s.indexOf(close, end);
    // 주석 안의 <form …> 은 닫는 태그가 없거나 줄이 * 로 시작한다
    const line = s.slice(s.lastIndexOf("\n", m.index) + 1, m.index);
    if (/^\s*(\*|\/\/)/.test(line)) return [];
    return [{ file, open: s.slice(m.index, end + 1), body: s[end - 1] === "/" || shut < 0 ? "" : s.slice(end + 1, shut) }];
  }));
}
const attr = (t: Tag, a: string) => new RegExp(`\\b${a}="([^"]*)"`).exec(t.open)?.[1];
const attrCode = (t: Tag, a: string) => new RegExp(`\\b${a}=\\{([\\w.]+)`).exec(t.open)?.[1];
/** 규칙에 어긋난 것이 예외와 똑같아야 한다: 새로 어긋난 것도, 없어진 예외도 실패 */
const same = (bad: string[], except: Record<string, string>) => expect([...new Set(bad)].sort()).toEqual(Object.keys(except).sort());

describe("고르는 칸", () => {
  const selects = tags("select").map((t) => ({ ...t, key: `${t.file.replace(/^src\/(app\/\(app\)\/|components\/)?/, "")} ${attr(t, "name") ?? attrCode(t, "value") ?? ""}` }));
  it("자료에서 온 목록에는 고른 값이 빠졌을 때의 선택지를 둔다: 첫 선택지가 말없이 저장되거나 다른 조건으로 찾지 않게", () => {
    expect(selects.length).toBeGreaterThan(35);
    same(selects.filter((t) => t.body.includes(".map(") && !/<GoneOption|withPicked\(/.test(t.body)).map((t) => t.key), SELECT_EXCEPT);
  });
  it("되채울 때와 새로 읽힌 목록에서 빠졌을 때, 두 길 모두 FormKeeper 가 그 값의 선택지를 붙인다", () => {
    const fk = src("src/components/FormKeeper.tsx");
    const part = (name: string) => fk.slice(fk.indexOf(`function ${name}(`), fk.indexOf("\n}\n", fk.indexOf(`function ${name}(`)));
    expect(part("restoreOnce")).toContain("addGone(");
    expect(part("keepPicks")).toContain("addGone(");
    expect(part("settle")).toContain("keepPicks(");
    expect(part("addGone")).toContain("goneText(");
  });
});
const SELECT_EXCEPT: Record<string, string> = {
  "SortPick.tsx ": "휴대폰의 정렬 고르기. 선택지를 표 머리글에서 읽고, 고르면 주소만 바뀐다(저장·검색에 쓰이지 않음)",
  "JumpDown.tsx ": "묶음 바로 가기. 고르면 그 자리로 내려갈 뿐이라 고른 값이 남지 않는다",
  "MemberPick.tsx ": "한 명씩 더하는 칸이라 고른 값이 남지 않는다. 고른 직원은 숨은 칸 member 로 보내고, 목록에 없는 직원도 이름을 보인다(gone)",
  "PayFiles.tsx ": "코드에 적힌 증빙 종류이고, 고르는 즉시 그 파일에 저장한다",
  "LeaderSave.tsx neo_next": "저장할 때 한 번 고르는 다음 팀장이라 저장된 값이 없다. 고르던 값은 FormKeeper 가 붙인다",
  "CardKind.tsx kind": "코드에 적힌 정해진 목록이라 빠지지 않는다",
  "TaxRulesEditor.tsx r.mode": "코드에 적힌 정해진 목록이라 빠지지 않는다",
  "leave/LeaveForm.tsx kind": "코드에 적힌 정해진 목록이라 빠지지 않는다",
  "leave/LeaveForm.tsx start_time": "코드에 적힌 정해진 목록이라 빠지지 않는다",
  "cards/page.tsx kind": "코드에 적힌 정해진 목록이라 빠지지 않는다",
  "leave/all/page.tsx year": "고른 해를 목록에 넣어 둔다",
  "leave/all/page.tsx team": "고른 팀을 목록에 넣어 둔다",
  "leave/members/page.tsx team": "고른 팀을 목록에 넣어 둔다",
  "leave/all/page.tsx kind": "코드에 적힌 정해진 목록이라 빠지지 않는다",
  "leave/all/page.tsx status": "코드에 적힌 정해진 목록이라 빠지지 않는다",
  "projects/carry/page.tsx state": "코드에 적힌 정해진 목록이라 빠지지 않는다",
  "UseKind.tsx kind": "코드에 적힌 정해진 목록이라 빠지지 않는다",
  "settings/audit/page.tsx action": "코드에 적힌 정해진 목록이라 빠지지 않는다",
  "settings/audit/page.tsx kind": "코드에 적힌 정해진 목록이라 빠지지 않는다",
  "settings/page.tsx smtpPort": "코드에 적힌 정해진 목록이라 빠지지 않는다. 저장된 포트가 목록에 없으면 옆에 알린다",
  "ProjectPick.tsx ": "고르던 값은 FormKeeper 가 붙이고, 저장된 프로젝트는 부르는 화면이 목록에 더한다",
  "PayeeFields.tsx picked": "값을 쥐지 않고 지금 계좌 칸에서 찾아 보인다",
  "cards/CardForm.tsx neo_subteam": "저장된 팀은 teamChoices 가 더하고, 고르던 팀은 FormKeeper 가 붙인다",
  "projects/ProjectForm.tsx subteam": "저장된 팀은 teamChoices 가 더하고, 고르던 팀은 FormKeeper 가 붙인다",
  "cards/page.tsx team": "고른 팀을 teamChoices 가 목록에 더한다",
  "cards/page.tsx user": "고른 사람을 목록에 더한다",
  "cards/page.tsx writer": "고른 사람을 목록에 더한다",
  "projects/[id]/lines/page.tsx cate1": "고른 이름을 목록에 더한다(names)",
  "projects/[id]/lines/page.tsx cate2": "고른 이름을 목록에 더한다(names)",
  "payments/page.tsx writer": "고른 사람을 목록에 더한다(writerOpts)",
  "projects/page.tsx writer": "고른 사람을 목록에 더한다(writerOpts)",
  "cards/page.tsx year": "고른 해를 목록에 더한다",
  "leave/page.tsx year": "목록에 없는 해는 올해로 본다",
  "leave/promo/page.tsx year": "목록에 없는 해는 가장 최근 해로 본다",
  "ledger/page.tsx year": "projectYears 가 고른 해를 목록에 더한다",
  "payments/page.tsx gyear": "projectYears 가 고른 해를 목록에 더한다",
  "projects/page.tsx gyear": "projectYears 가 고른 해를 목록에 더한다",
  "projects/carry/page.tsx year": "projectYears 가 고른 해를 목록에 더한다",
  "reserve/bill/[id]/page.tsx client_num": "저장된 값은 화면이 선택지로 더하고, 고르던 값은 FormKeeper 가 붙인다",
  "reserve/bill/[id]/page.tsx moved_from": "저장된 값은 화면이 선택지로 더하고, 고르던 값은 FormKeeper 가 붙인다",
  "reserve/new/page.tsx client_num": "새로 등록하는 폼이라 저장된 값이 없다. 고르던 값은 FormKeeper 가 붙인다",
  "reserve/new/page.tsx moved_from": "새로 등록하는 폼이라 저장된 값이 없다. 고르던 값은 FormKeeper 가 붙인다",
  "settings/page.tsx from": "고르고 바로 실행하는 폼이라 저장된 값이 없다. 고르던 값은 FormKeeper 가 붙인다",
};

describe("폼", () => {
  const forms = tags("ActionForm").map((t) => ({ ...t, key: `${t.file.replace(/^src\/(app\/\(app\)\/|components\/)?/, "")} ${attrCode(t, "action")}` }));
  it("날것 <form> 은 찾기(GET)에만 쓴다: 저장 폼은 ActionForm 이라야 되채우기·「저장 안 함」·중복 저장 막기가 붙는다", () => {
    same(tags("form").filter((t) => !/method="get"/i.test(t.open)).map((t) => t.file), { "src/components/ActionForm.tsx": "ActionForm 자신" });
  });
  it("저장된 값을 보이는 폼은 그 값의 지문(ver)을 준다: 남이 고친 뒤에도 옛 값이 남지 않게", () => {
    expect(forms.length).toBeGreaterThan(50);
    same(forms.filter((t) => !/\bver=/.test(t.open) && !t.body.includes("<Once") && /default(Value|Checked)=/.test(t.body)).map((t) => t.key), VER_EXCEPT);
  });
  it("새로 등록하는 폼은 한 번만 저장되는 표(Once)를 둔다", () => {
    same(forms.filter((t) => !t.body.includes("<Once") && /^(add|save(Bill|Use|Reserve|Project|CardUse|Card|Partner|Client|Member|PaymentAction)$)/.test(attrCode(t, "action") ?? "")).map((t) => t.key), ONCE_EXCEPT);
  });
});
const VER_EXCEPT: Record<string, string> = {
  "settings/page.tsx renameTeamAction": "빈칸에서 고르고 바로 실행한다. 저장된 값을 보이지 않는다",
  "settings/page.tsx testMailAction": "시험 메일을 받을 주소만 적는다. 저장하지 않는다",
};
const ONCE_EXCEPT: Record<string, string> = {
  "reserve/[id]/page.tsx saveReserve": "이미 있는 리저브를 고치는 폼이다(ver 가 있다)",
};

describe("폼 없이 부르는 저장", () => {
  it("줄 저장을 바로 부르는 부품은 적던 것을 스스로 지킨다(되채우기 덩어리·로그인 화면으로 옮김·새 버전)", () => {
    const direct = files.filter((f) => /^"use client"/.test(tsx.get(f)!) && /from "@\/app\/.*[aA]ctions"/.test(tsx.get(f)!));
    expect(direct).toEqual(expect.arrayContaining(["src/components/LineCells.tsx", "src/components/NewLineRows.tsx"]));
    // 보내는 길은 useRowAct(줄)·useAsk(물음 창) 둘뿐이고, 두 길 모두 로그인 화면으로 옮김·새 버전을 가린다. 직접 보내는 부품은 스스로 가린다
    const safe = (f: string) => ["movedAway(", "staleNotice("].every((w) => src(f).includes(w));
    expect(["src/components/RowToasts.tsx", "src/components/useAsk.ts"].filter((f) => !safe(f))).toEqual([]);
    same(direct.filter((f) => !/useRowAct\(\)|useAsk\(/.test(tsx.get(f)!) && !safe(f)), {});
    for (const f of ["LineCells", "NewLineRows"]) for (const w of ["useRowAct(", "useKeepGroup("]) expect(tsx.get(`src/components/${f}.tsx`), f).toContain(w);
  });
});

describe("함께 정하는 칸", () => {
  it("한쪽만 다른 사람 값으로 바뀌면 아무도 정하지 않은 것이 되는 칸은 같은 묶음(data-together)이다", () => {
    const set = (f: string, n: string) => tags("(?:input|select)").concat(tags("DateInput")).find((t) => t.file.endsWith(f) && attr(t, "name") === n)?.open.match(/data-together="(\w+)"/)?.[1];
    // 행사 시작·종료일은 두 칸을 한 값으로 쥔다(ProjectPairs.EventDates: 겹치면 묶음째 알린다)
    const pairs = src("src/components/ProjectPairs.tsx"), ev = pairs.slice(pairs.indexOf("function EventDates("), pairs.indexOf("function ClientFields("));
    expect(ev).toMatch(/useKeptValue<Dates>\(\{ key: "dates"/);
    for (const k of ["start", "end"]) expect(ev, k).toMatch(new RegExp(`name="${k}_date" value=\\{val\\.${k}\\}`));
    expect(src("src/app/(app)/projects/ProjectForm.tsx")).toContain("<EventDates ");
    for (const n of ["yearFrom", "yearTo"]) expect(set("settings/page.tsx", n), n).toBe("years");
    for (const n of ["smtpHost", "smtpPort", "smtpUser"]) expect(set("settings/page.tsx", n), n).toBe("smtp");
    expect(src("src/app/(app)/inbox/calendar.tsx")).toContain("<EventDates cal ");
    for (const n of ["start_date", "end_date"]) expect(set("leave/LeaveForm.tsx", n), n).toBe("days");
    expect(src("src/components/FormKeeper.tsx")).toMatch(/togetherClash\(form, /);
  });
});

describe("지운 자료에 적던 것 (12-30)", () => {
  /** `이름:${번호}` 의 이름 */
  const kind = (t: Tag, a: string) => t.open.split(`${a}={`)[1]?.match(/^[^`}]*`([\w-]+):/)?.[1];
  const all = tags("ActionForm");
  it("삭제 폼에는 무엇을 지우는지(data-drops)를 적는다: 같은 화면에서 그 자료를 고치던 글이 「다시 채우지 못한 것」으로 뜨지 않게", () => {
    const bare = all.filter((t) => /\baction=\{remove/.test(t.open) && !kind(t, "data-drops")).map((t) => `${t.file.replace(/^src\/(app\/\(app\)\/|components\/)?/, "")} ${attrCode(t, "action")}`);
    same(bare, NO_DROPS);
  });
  it("페이먼트의 결재 폼 가운데 입력칸이 있는 것(반려 사유, 승인의 지급예정일)에도 삭제 폼과 같은 이름이 있다", () => {
    const pay = all.filter((t) => t.file.endsWith("PaymentButtons.tsx") && /action=\{decidePayment\}/.test(t.open));
    expect(pay.filter((t) => /data-item=\{`pay:/.test(t.open)).length).toBe(2);
    expect(pay.length).toBe(3); // 나머지 하나(요청 취소)는 입력칸이 없다
  });
  it("그 이름은 고치는 폼이나 줄(data-item·견적 항목의 덩어리)에도 있다", () => {
    const items = new Set([...tsx.values()].flatMap((s) => [...s.matchAll(/data-item=\{[^`}]*`([\w-]+):/g)].map((m) => m[1])));
    items.add("line"); // 견적 항목은 줄마다 덩어리(useKeep)의 key 로 가린다
    expect(all.map((t) => kind(t, "data-drops")).filter((k) => k && !items.has(k))).toEqual([]);
  });
});
const NO_DROPS: Record<string, string> = {
  "cards/page.tsx removeCardUse": "고치는 폼은 다른 화면(cards/[id]/edit)에 있다",
  "projects/page.tsx removeProject": "고치는 폼은 다른 화면(projects/[id]/edit)에 있다",
};

describe("고른 것의 내용을 다른 칸에 옮겨 적는 고르는 칸 (오-01)", () => {
  it("고른 값(열쇠)을 보내지 않는 것은 정해 둔 것뿐이다: 서버가 고른 것이 아직 있는지 알 수 없으므로, 목록이 바뀌면 옮겨 적은 내용을 다시 넣지 않아야 한다", () => {
    const bare = tags("select").filter((t) => !/\sname=/.test(t.open)).map((t) => `${t.file.replace(/^src\/(app\/\(app\)\/|components\/)?/, "")} ${attrCode(t, "value") ?? ""}`);
    same(bare, BARE_SELECT);
    // 계좌·담당자는 업체와 고를 목록에 함께 딸린 값이다
    const pf = src("src/components/PayeeFields.tsx");
    expect(pf).toContain("const from = JSON.stringify([props.of, props.choices]);");
    expect(pf).toMatch(/useKeptAccount\([^;]*, props\.of, from\);/);
    expect(pf).toMatch(/key: "contact"[^;]*\bof: from,/);
  });
});
const BARE_SELECT: Record<string, string> = {
  "SortPick.tsx ": "정렬만 바꾼다. 서버가 아는 이름(SORTS)이 아니면 기본 순서로 본다",
  "JumpDown.tsx ": "묶음 바로 가기. 그 자리로 내려갈 뿐이다",
  "MemberPick.tsx ": "고른 직원은 숨은 칸 member 로 보내고, 저장할 때 서버가 그 직원을 다시 본다(eventExtra.saveMembers)",
  "PayFiles.tsx ": "폼으로 보내지 않고(form=\"\") 고르는 즉시 그 파일에 저장한다",
  "PayeeFields.tsx picked": "고른 업체의 계좌·담당자를 옮겨 적는다. 목록이 바뀌면 다시 넣지 않는다",
  "TaxRulesEditor.tsx r.mode": "코드에 적힌 정해진 목록이라 빠지지 않고, 표 전체를 숨은 칸 하나로 보낸다",
};

describe("답을 못 받은 등록을 되채우는 폼 (삼-03)", () => {
  it("한 번용 표(<Once />)는 새로 등록하는 폼에만 있고, 되채우지 않는 폼이면 적는 칸이 없다: 표가 있는 폼은 보낸 값을 다른 사람이 고친 값과 합치지 않고 그대로 되돌린다", () => {
    let seen = 0;
    for (const f of files) for (const m of tsx.get(f)!.matchAll(/<ActionForm\b(?:(?!<\/ActionForm>)[\s\S])*?<Once \/>(?:(?!<\/ActionForm>)[\s\S])*/g)) {
      seen++;
      expect(/name="_ver"/.test(m[0]) && !/\{!\w+ && <Once \/>\}/.test(m[0]), f).toBe(false);
      if (/data-nokeep/.test(m[0])) expect(m[0], f).not.toMatch(/<(?!input type="hidden")(?:input|select|textarea|\w*(?:Input|Picker|Fields|Money))\b/);
    }
    expect(seen).toBe(files.reduce((n, f) => n + (tsx.get(f)!.match(/<Once \/>/g) ?? []).length, 0));
  });
  it("값을 쥔 부품은 모두 겹침을 보인다: 보낸 값과 새 기본값이 다른 것을 말없이 두지 않는다(사-03)", () => {
    const users = files.filter((f) => /\b(?:useKeptValue|useKeptAccount)[<(]/.test(tsx.get(f)!) && !/keepGroup/.test(f));
    expect(users).toContain("src/components/StartMoney.tsx");
    expect(users.filter((f) => !/<ClashNote\b/.test(tsx.get(f)!))).toEqual([]);
    for (const f of users) for (const m of tsx.get(f)!.matchAll(/const (\{[^}]*\}) = useKeptValue/g)) expect(m[1], f).toMatch(/\bclash\b.*\btake\b/);
  });
  it("등록이 다시 왔는지 가리려고 화면의 기본값을 따로 숨겨 보내지 않는다: 보낸 값 되돌리기 하나로 한다(사-02)", () => {
    expect(files.filter((f) => /_auto_|autoField/.test(tsx.get(f)!))).toEqual([]);
    const act = src("src/lib/action.ts");
    expect(act).not.toMatch(/_auto_|autoField/);
    expect(act.match(/&free=1/g), "저장된 것 없음은 읽어 확인하는 noneMade 의 답으로 한 곳만 알린다(사-04)").toHaveLength(1);
    // 안내 글도 같은 답으로 정하고, 저장되지 않았다는 글은 한 곳에서만 만든다(오-02)
    expect(act.match(/저장되지 않았으니 /g)).toHaveLength(1);
    expect(act.match(/\bdbMessage\(e, [^;]*none/g)).toHaveLength(2);
    // 그 자리 저장(reply)으로 등록하는 것은 보낸 표를 넘긴다: 빠지면 확인하지 못한 때에도 저장되지 않았다고 한다
    const replies = (readdirSync("src/app", { recursive: true }) as string[]).filter((f) => f.endsWith(".ts")).flatMap((f) => src(`src/app/${f}`).split(/(?=\breply\(\[|\breply\(Object)/).slice(1).map((x) => x.slice(0, x.search(/\n  \}.*\);/) + 40)));
    const makes = replies.filter((x) => /\b(?:firstTime|usedRow)\(/.test(x));
    expect([replies.length, makes.length], "등록하지 않는 둘과, 저장하기 전에 바뀌는 것을 알려 주는 것 둘(askOff, askHire)").toEqual([7, 3]);
    expect(makes.filter((x) => !/\n  \}, (?:input\?\.once|fd\.get\("_once"\))\);/.test(x))).toEqual([]);
  });
  it("값을 쥔 부품은 useKeptValue 를 쓴다(보낸 값 그대로 담고 되돌리는 일을 맡는다). 직접 맡는 곳은 화면이 바꿔 넣는 기본값이 없거나 늘 되돌리는 곳뿐이다", () => {
    expect(files.filter((f) => /\buseKeepGroup\(\{/.test(tsx.get(f)!)).sort()).toEqual([
      "src/app/(app)/cards/CardItems.tsx", // 새로 쓸 때 줄을 늘 통째로 되돌린다
      "src/app/(app)/cards/CardPick.tsx", // 새로 쓸 때 고른 카드(지난번 카드 포함)를 늘 되돌린다
      "src/app/(app)/leave/PlanRows.tsx", // 줄 수만 맡는다
      "src/components/LineCells.tsx", // 저장된 줄 고치기: 등록이 아니다
      "src/components/NewLineRows.tsx", // 새 줄은 줄마다 제 표가 있고, 비어 있는 채로 선다
      "src/components/QuoteRows.tsx", // 줄 수만 맡는다
    ]);
  });
});

describe("못 채운 글(leftOver)", () => {
  const lo = src("src/components/leftOver.tsx"), fk = src("src/components/FormKeeper.tsx");
  it("글마다 까닭을 준다: 까닭 없이 글만 남기는 길이 없다", () => {
    for (const why of ["gone", "form", "locked", "base", "option", "old", "away"]) expect(lo, why).toMatch(new RegExp(`\\b${why}: "`));
    for (const f of files.filter((x) => x !== "src/components/leftOver.tsx"))
      for (const m of tsx.get(f)!.matchAll(/\bleave\(([^;]*)\);/g)) expect(m[1], f).toMatch(/because\(|left|leaveOf/);
  });
  it("다른 화면으로 옮겼을 뿐이면 지워졌거나 잠겼다고 하지 않는다. 그 화면으로 돌아오면 다시 채우고 안내를 지운다", () => {
    expect(fk).toMatch(/leaveOf\(r, hasErr \? "form" : "away"\)/); // 오류로 돌아온 것만 지워졌거나 볼 수 없게 된 것이다
    expect(fk).toMatch(/leaveOf\(recOf\(h\), hasErr \? "form" : "away"\)/);
    expect(fk).toMatch(/if \(gone === "away" && otherQuery\(rec\) && !targetOf\(rec, other\)\) \{[^}]*leaveOf\(rec, "away"\);/); // 경로가 같고 주소 조건만 바뀐 것(정렬·다른 건 열기)
    expect(fk.match(/otherQuery\(/g), "주소 조건은 화면이 다 선 뒤 폼이 없을 때만 본다(삼-01)").toHaveLength(1);
    expect(fk).toMatch(/const came = takeAway\(who\);/);
  });
  it("자리는 되채우기마다 따로다: 같은 폼의 다음 되채우기나 화면 이동이 앞 글을 지우지 않는다(5차 검토 24)", () => {
    expect(fk).not.toMatch(/leave\(rec,/);
    expect(fk).toMatch(/leave\(decided, /);
  });
  it("다른 사람이 로그인하면 앞 사람의 글을 버린다", () => {
    expect(fk).toContain("ownLeft(whoNow())");
    expect(lo).toMatch(/who/);
  });
});

describe("안내", () => {
  it("되채운 폼을 펼치는 곳은 FormKeeper 하나다", () => {
    expect(src("src/components/RejectBox.tsx")).not.toMatch(/addEventListener\("p8:|setOpen\(true\)/);
    expect(src("src/components/FormKeeper.tsx")).toMatch(/\bunfold\(form\)/);
  });
  it("새 항목이 여럿이면 어느 항목의 안내인지 적는다", () => {
    const s = src("src/components/NewLineRows.tsx");
    expect(s).toContain("const who = `${row} 항목: `");
    expect(s).toContain("msg: who + r.msg");
    expect(s).toContain("renameToast(named.current, who)");
  });
  it("고른 팀이 그사이 없어졌으면 「골라 주세요」가 아니라 없어졌다고 알린다", () => {
    for (const f of ["projects", "cards", "members"]) expect(src(`src/app/(app)/${f}/actions.ts`), f).toContain("TEAM_GONE");
  });
});
