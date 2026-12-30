import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * 저장 동작이 넘어온 값을 「지금 저장된 값」과 견주어 받을지 정하면(목록에서 뺀 팀·없어진 세금 구분·메모 붙은 금액 등),
 * 그 전에 화면을 연 뒤 바뀌었는지부터 봐야 한다. 아니면 남이 먼저 고쳤을 때 손대지 않은 칸이 잘못되었다고 알린다.
 * first: 저장된 값과 견주는 첫 줄. 새 저장 동작이 저장된 값과 견주면 여기에 더한다.
 */
const SAVES = [
  { file: "projects", fn: "saveProject", ver: "PROJECT_VER", first: "await readProject(fd, me, cur)" },
  { file: "payments", fn: "savePaymentAction", ver: "PAYMENT_VER", first: "existing?.pay_date" },
  { file: "members", fn: "saveMember", ver: "MEMBER_VER", first: "read(fd, st, cur)" },
  { file: "partners", fn: "savePartner", ver: "PARTNER_VER", first: "" },
  { file: "clients", fn: "saveClient", ver: "CLIENT_VER", first: "" },
  { file: "cards", fn: "saveCardUse", ver: "CARD_VER", first: "" },
  { file: "cards/master", fn: "saveCard", ver: "CARD_MASTER_VER", first: "" },
];

describe("저장된 값과 견주기 전에 화면 지문부터 본다", () => {
  for (const s of SAVES)
    it(`${s.file} ${s.fn}`, () => {
      const src = readFileSync(`src/app/(app)/${s.file}/actions.ts`, "utf8");
      const at = src.indexOf(`export async function ${s.fn}(`);
      expect(at, "저장 동작을 찾지 못함").toBeGreaterThan(-1);
      const next = src.indexOf("\nexport async function ", at + 1);
      const body = src.slice(at, next < 0 ? undefined : next);
      const seen = body.search(new RegExp(`checkSeen\\(str\\(fd, "_ver", 40\\), \\w+, ${s.ver}\\)`));
      expect(seen).toBeGreaterThan(-1);
      if (s.first) expect(body.indexOf(s.first)).toBeGreaterThan(seen);
    });
});
