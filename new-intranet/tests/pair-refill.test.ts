/**
 * 프로젝트 양식의 짝 칸(PO 번호·「없음」, 행사 시작·종료일)이 저장이 거절된 뒤 다시 채워질 때 하는 일.
 * 두 칸은 늘 한 사람이 정한 한 쌍이어야 한다: 따로 채우면 아무도 정하지 않은 짝이 저장됐다. 부품을 실제로 움직여 본다(runHooks).
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement, type Ref } from "react";

vi.mock("react", async (real) => ({ ...(await real<typeof import("react")>()), ...(await import("./runHooks")).hooks }));
vi.mock("@/app/(app)/clients/actions", () => ({ registerClient: async () => ({}) }));

import { ClashNote } from "@/components/ClashNote";
import { DateInput } from "@/components/DateInput";
import { EDITED, FORM_SAVED, groupsOf, keptOf } from "@/components/keepGroup";
import { EventDates, PoFields } from "@/components/ProjectPairs";
import { TaxRulesEditor } from "@/components/TaxRulesEditor";
import { AmountInput } from "@/components/AmountInput";
import { AccountFields, useKeptAccount } from "@/components/AccountFields";
import { PayeeFields } from "@/components/PayeeFields";
import { StartMoney } from "@/components/StartMoney";
import type { TaxRule } from "@/lib/taxFormula";
import { PO_ASK, type Po } from "@/lib/po";
import { mount } from "./runHooks";

class Field { constructor(public form: unknown) {} }
const formOf = () => ({}) as HTMLFormElement;
beforeAll(() => {
  vi.stubGlobal("HTMLInputElement", Field);
});
beforeEach(() => {
  vi.stubGlobal("window", new EventTarget());
});
type Part<P extends object> = (p: P) => unknown;
/** 양식을 연다. kept: 저장을 눌렀을 때 보관되는 것, refill: 거절돼 새로 그린 양식에 보관한 것을 도로 넣기(FormKeeper 가 하는 일) */
function open<P extends object>(part: Part<P>, props: P) {
  const form = formOf();
  const on = mount(part, props, new Field(form));
  const item = () => groupsOf(form)[0];
  return {
    ...on, form,
    kept: () => { const k = keptOf(item().it); return k && (JSON.parse(JSON.stringify(k)) as typeof k); },
    refill: (k: ReturnType<typeof keptOf>) => item().g.put(k!.orig, k!.mine, k!.open),
    clash: () => on.part(ClashNote)?.props as { other: string; onTake: () => void } | undefined,
  };
}
const po = (gbn: "Y" | "N", number: string): { saved: Po } => ({ saved: { po_gbn: gbn, po_number: number } });
const poNow = (x: { field: (n: string) => { props: Record<string, any> } }) => [x.field("po_gbn").props.checked ? "N" : "Y", x.field("po_number").props.value];
/** 「없음」 체크 칸 */
const tick = (x: { field: (n: string) => { props: Record<string, any> } }, checked: boolean) => x.field("po_gbn").props.onChange({ target: { checked } });
const nosOf = (x: { all: () => { props: Record<string, any> }[] }) => x.all().filter((e) => e.props.name === "po_number");
const datesNow = (x: { all: () => { type: unknown; props: Record<string, any> }[] }) => x.all().filter((e) => e.type === DateInput).map((e) => e.props.value);

describe("PO 번호·「없음」 다시 채우기", () => {
  it("고치지 않았으면 보관하지 않고, 다른 사람이 저장한 값을 그대로 보인다", () => {
    const a = open(PoFields, po("N", ""));
    expect(a.kept()).toBeNull();
    a.update(po("Y", "KB-2"));
    expect(poNow(a)).toEqual(["Y", "KB-2"]);
    expect(a.clash()).toBeUndefined();
  });
  it("적은 번호는 여부와 함께 돌아온다", () => {
    const a = open(PoFields, po("N", ""));
    a.type("po_number", "KA-1");
    expect(poNow(a)).toEqual(["Y", "KA-1"]);
    const b = open(PoFields, po("N", ""));
    expect(b.refill(a.kept())).toBe(true);
    expect(poNow(b)).toEqual(["Y", "KA-1"]);
    expect(b.clash()).toBeUndefined();
  });
  it("「없음」으로 바꾼 것도 돌아온다: 저장된 번호가 남아 다시 「있음」이 되지 않는다", () => {
    const a = open(PoFields, po("Y", "KA-1"));
    tick(a, true);
    const b = open(PoFields, po("Y", "KA-1"));
    b.refill(a.kept());
    expect(poNow(b)).toEqual(["N", ""]);
  });
  it("둘이 다르게 고쳤으면 내 한 쌍을 두고 다른 사람의 한 쌍을 알린다. 「그 값으로」는 두 칸을 함께 바꾼다", () => {
    const a = open(PoFields, po("Y", "KA-1"));
    tick(a, true);
    const b = open(PoFields, po("Y", "KB-2"));
    b.refill(a.kept());
    expect(poNow(b)).toEqual(["N", ""]);
    expect(b.clash()?.other).toBe("KB-2");
    b.clash()!.onTake();
    expect(poNow(b)).toEqual(["Y", "KB-2"]);
    expect(b.clash()).toBeUndefined();
  });
  it("겹침을 정하지 않은 채 또 거절돼도 겹친 표시가 남는다", () => {
    const a = open(PoFields, po("N", ""));
    a.type("po_number", "KA-1");
    const b = open(PoFields, po("Y", "KB-2"));
    b.refill(a.kept());
    const c = open(PoFields, po("Y", "KB-2"));
    c.refill(b.kept());
    expect(poNow(c)).toEqual(["Y", "KA-1"]);
    expect(c.clash()?.other).toBe("KB-2");
  });
  it("「없음」을 잘못 골랐다 되돌리면 번호가 돌아오고, 직접 지운 번호는 돌아오지 않는다", () => {
    const a = open(PoFields, po("Y", "KA-1"));
    tick(a, true);
    tick(a, false);
    expect(poNow(a)).toEqual(["Y", "KA-1"]);
    a.type("po_number", "");
    tick(a, true);
    tick(a, false);
    expect(poNow(a)).toEqual(["Y", ""]);
  });
  it("되채운 번호도 「없음」을 켰다 끄면 돌아온다", () => {
    const a = open(PoFields, po("Y", "KA-1"));
    a.type("po_number", "KA-9");
    const b = open(PoFields, po("Y", "KA-1"));
    b.refill(a.kept());
    tick(b, true);
    tick(b, false);
    expect(poNow(b)).toEqual(["Y", "KA-9"]);
  });
  it("다른 사람이 정한 「없음」을 받은 뒤 끄면 내가 적었던 번호가 돌아온다", () => {
    const a = open(PoFields, po("Y", "KA-1"));
    a.type("po_number", "KA-9");
    const b = open(PoFields, po("N", ""));
    b.refill(a.kept());
    b.clash()!.onTake();
    expect(poNow(b)).toEqual(["N", ""]);
    tick(b, false);
    expect(poNow(b)).toEqual(["Y", "KA-9"]);
  });
  it("여러 번호를 붙여 넣으면 선택한 글자는 바뀌고, 커서만 있으면 적힌 번호가 남는다", () => {
    const paste = (x: Parameters<typeof nosOf>[0], from: number, to: number) => nosOf(x)[0].props.onPaste({ clipboardData: { getData: () => "KB-1, KB-2" }, preventDefault() {}, currentTarget: { selectionStart: from, selectionEnd: to } });
    const a = open(PoFields, po("Y", "KA-1")), b = open(PoFields, po("Y", "KA-1"));
    paste(a, 0, 4);
    expect(nosOf(a).map((e) => e.props.value)).toEqual(["KB-1", "KB-2"]);
    paste(b, 4, 4);
    expect(nosOf(b).map((e) => e.props.value)).toEqual(["KA-1", "KB-1", "KB-2"]);
    // 커서가 번호 가운데 있어도 그 번호를 쪼개지 않는다
    const m = open(PoFields, po("Y", "KA-1"));
    paste(m, 2, 2);
    expect(nosOf(m).map((e) => e.props.value)).toEqual(["KA-1", "KB-1", "KB-2"]);
  });
  it("고치면 그 폼을 적던 폼으로 알리고, 저장이 끝나면 보관할 것이 없다", () => {
    const told: unknown[] = [];
    window.addEventListener(EDITED, (e) => told.push((e as CustomEvent).detail));
    const a = open(PoFields, po("N", ""));
    a.type("po_number", "KA-1");
    expect(told).toEqual([a.form]);
    const sent = new Event("submit");
    Object.defineProperty(sent, "target", { value: a.form });
    window.dispatchEvent(sent);
    a.update(po("Y", "KA-1"));
    window.dispatchEvent(new CustomEvent(FORM_SAVED, { detail: a.form }));
    expect(a.kept()).toBeNull();
  });
});

describe("PO 번호 여러 개", () => {
  it("저장된 번호가 하나씩 칸에 나뉘고, 하나를 더하거나 제외해도 나머지는 그대로다", () => {
    const a = open(PoFields, po("Y", "KA-1, KA-2"));
    expect(nosOf(a).map((e) => e.props.value)).toEqual(["KA-1", "KA-2"]);
    expect(a.kept()).toBeNull();
    a.all().find((e) => e.props.children === "번호 추가")!.props.onClick();
    expect(nosOf(a)).toHaveLength(3);
    nosOf(a)[2].props.onChange({ target: { value: "KA-3" } });
    a.all().find((e) => e.props["aria-label"] === "PO 번호 1 제외")!.props.onClick();
    expect(nosOf(a).map((e) => e.props.value)).toEqual(["KA-2", "KA-3"]);
    const b = open(PoFields, po("Y", "KA-1, KA-2"));
    b.refill(a.kept());
    expect(nosOf(b).map((e) => e.props.value)).toEqual(["KA-2", "KA-3"]);
  });
  it("번호도 없고 「없음」도 아니면 첫 칸이 필수이고, 「없음」이면 칸이 잠긴다", () => {
    const a = open(PoFields, { saved: PO_ASK });
    expect(nosOf(a)[0].props).toMatchObject({ required: true, disabled: false });
    tick(a, true);
    expect(nosOf(a)[0].props).toMatchObject({ required: false, disabled: true });
    expect(nosOf(open(PoFields, po("Y", "KA-1")))[0].props.required).toBe(false);
  });
});

describe("행사 시작·종료일 다시 채우기", () => {
  const was = { start: "2027-03-02", end: "2027-03-04" };
  it("나만 고쳤으면 두 날짜가 함께 돌아온다", () => {
    const a = open(EventDates, was);
    a.type("start_date", "2027-03-01");
    const b = open(EventDates, was);
    b.refill(a.kept());
    expect(datesNow(b)).toEqual(["2027-03-01", "2027-03-04"]);
    expect(b.clash()).toBeUndefined();
  });
  it("나는 시작일을, 다른 사람은 종료일을 고쳤으면 섞지 않는다", () => {
    const a = open(EventDates, was);
    a.type("start_date", "2027-03-01");
    const b = open(EventDates, { start: "2027-03-02", end: "2027-03-08" });
    b.refill(a.kept());
    expect(datesNow(b)).toEqual(["2027-03-01", "2027-03-04"]);
    expect(b.clash()?.other).toBe("2027.03.02 ~ 2027.03.08");
    b.clash()!.onTake();
    expect(datesNow(b)).toEqual(["2027-03-02", "2027-03-08"]);
  });
  it("다른 사람만 고쳤으면 그 기간을 보인다", () => {
    const a = open(EventDates, was);
    a.update({ start: "2027-04-01", end: "2027-04-02" });
    expect(datesNow(a)).toEqual(["2027-04-01", "2027-04-02"]);
    expect(a.clash()).toBeUndefined();
  });
});

describe("행사 시간이 밤을 넘기면 (1-1 점검 37번과 같은 규칙)", () => {
  it("종료일을 비워 두었으면 다음 날로 채우고 시간을 따라 비운다. 직접 입력한 종료일은 그대로 둔다", () => {
    const was = { start: "2027-01-20", end: "", startTime: "22:00", endTime: "" };
    const a = open(EventDates, was);
    a.type("end_time", "02:00");
    expect(datesNow(a)).toEqual(["2027-01-20", "2027-01-21"]);
    a.type("end_time", "23:00");
    expect(datesNow(a)).toEqual(["2027-01-20", ""]);
    const b = open(EventDates, { ...was, end: "2027-01-25" });
    b.type("end_time", "02:00");
    expect(datesNow(b)).toEqual(["2027-01-20", "2027-01-25"]);
    b.type("end_date", "");
    b.field("end_date").props.onBlur();
    expect(datesNow(b)).toEqual(["2027-01-20", "2027-01-21"]);
  });
  it("저장해 둔 밤샘 행사는 시작일을 옮기면 종료일이 따라온다", () => {
    const a = open(EventDates, { start: "2027-01-20", end: "2027-01-21", startTime: "22:00", endTime: "02:00" });
    a.type("start_date", "2027-01-25");
    expect(datesNow(a)).toEqual(["2027-01-25", "2027-01-26"]);
    a.type("start_date", "");
    a.type("start_date", "2027-01-10");
    expect(datesNow(a)).toEqual(["2027-01-10", "2027-01-11"]);
  });
  it("이 화면이 채운 종료일은 되채운 뒤에도 시간을 따라 비워지고, 「그 값으로」 받은 종료일은 비우지 않는다", () => {
    const was = { start: "2027-01-20", end: "", startTime: "22:00", endTime: "" }, a = open(EventDates, was);
    a.type("end_time", "02:00");
    const b = open(EventDates, was);
    b.refill(a.kept());
    b.type("end_time", "23:00");
    expect(datesNow(b)).toEqual(["2027-01-20", ""]);
    const c = open(EventDates, { start: "2027-01-20", end: "2027-01-21", startTime: "14:00", endTime: "12:00" });
    c.refill(a.kept());
    c.clash()!.onTake();
    c.type("end_time", "15:00");
    expect(datesNow(c)).toEqual(["2027-01-20", "2027-01-21"]);
  });
});

describe("화면이 미리 넣은 금액 (삼-03)", () => {
  const at = (start: number) => ({ name: "price", label: "금액", start });
  const now = (x: { all: () => { type: unknown; props: Record<string, any> }[] }) => x.all().find((e) => e.type === AmountInput)!.props.value;
  /** 답을 못 받은 등록에서 보낸 것(FormKeeper 가 담는 꼴) */
  const sent = (x: { form: HTMLFormElement }) => JSON.parse(JSON.stringify(keptOf(groupsOf(x.form)[0].it, true)));
  it("답을 못 받은 등록은 손대지 않은 금액도 보낸 값 그대로 되돌리고, 화면이 새 잔액을 보내도 바꾸지 않는다. 적던 글로는 남기지 않는다", () => {
    const a = open(StartMoney, at(500));
    expect(a.kept()).toBeNull();
    const k = sent(a);
    expect(k.text).toBe("");
    const b = open(StartMoney, at(200));
    expect(groupsOf(b.form)[0].g.put(k.orig, k.mine, k.open, true)).toBe(true);
    expect(now(b)).toBe("500");
    b.update(at(100));
    expect(now(b)).toBe("500");
  });
  it("저장된 것이 없다고 확인된 뒤(보낸 등록이 아님)에는 손대지 않은 금액이 새 잔액을 따른다", () => {
    const k = sent(open(StartMoney, at(500)));
    const b = open(StartMoney, at(200));
    b.refill(k);
    expect(now(b)).toBe("200");
  });
});

describe("답을 못 받은 등록의 기본값이 그사이 바뀜 (사-03·12)", () => {
  const at = (start: number) => ({ name: "price", label: "금액", start });
  const now = (x: { all: () => { type: unknown; props: Record<string, any> }[] }) => x.all().find((e) => e.type === AmountInput)!.props.value;
  const sent = (x: { form: HTMLFormElement }) => JSON.parse(JSON.stringify(keptOf(groupsOf(x.form)[0].it, true)));
  const back = (x: { form: HTMLFormElement }, k: ReturnType<typeof sent>, unknown: boolean) => groupsOf(x.form)[0].g.put(k.orig, k.mine, k.open, unknown);
  it("보낸 잔액을 두고 새 잔액을 알린다. 「그 값으로」면 새 잔액이다", () => {
    const k = sent(open(StartMoney, at(1000)));
    const same = open(StartMoney, at(1000));
    back(same, k, true);
    expect(same.clash()).toBeUndefined();
    same.update(at(700));
    expect([now(same), same.clash()?.other]).toEqual(["1,000", "700"]);
    const b = open(StartMoney, at(700));
    back(b, k, true);
    expect([now(b), b.clash()?.other]).toEqual(["1,000", "700"]);
    b.clash()!.onTake();
    expect([now(b), b.clash()]).toEqual(["700", undefined]);
  });
  it("한 번 되채운 뒤 저장된 것이 없다고 확인되면 손대지 않은 금액은 새 잔액, 고친 금액은 그대로다", () => {
    for (const typed of [false, true]) {
      const b = open(StartMoney, at(700));
      back(b, sent(open(StartMoney, at(1000))), true);
      if (typed) b.all().find((e) => e.type === AmountInput)!.props.onValue("300");
      const again = sent(b);
      for (const c of [b, open(StartMoney, at(700))]) {
        back(c, again, false);
        expect(now(c), String(typed)).toBe(typed ? "300" : "700");
        // 고친 금액에 붙는 상대 값은 새 잔액이다. 예전엔 (빈칸)이라 「그 값으로」가 금액을 비웠다(오-04)
        expect(c.clash()?.other).toBe(typed ? "700" : undefined);
      }
      if (!typed) continue;
      b.clash()!.onTake();
      expect([now(b), b.clash()]).toEqual(["700", undefined]);
    }
  });
  it("업체의 등록 계좌가 바뀌었으면 보낸 계좌를 두고 새 계좌를 알린다", () => {
    let k!: ReturnType<typeof useKeptAccount>;
    const Box = (p: { account: string }) => ((k = useKeptAccount({ bank: "신한은행", account: p.account, holder: "가" }, "가업체")), createElement("input", { ref: k.box as Ref<HTMLInputElement> }));
    const was = sent(open(Box, { account: "110-1" }));
    const b = open(Box, { account: "999-9" });
    back(b, was, true);
    expect([k.val.account, k.clash?.account]).toEqual(["110-1", "999-9"]);
    back(b, sent(b), false);
    expect([k.val.account, k.clash]).toEqual(["999-9", null]);
  });
});

describe("등록 계좌가 여럿인 업체에서 고른 뒤 목록이 바뀜 (오-01)", () => {
  type Payee = Parameters<typeof PayeeFields>[0]["choices"][number];
  const payee = (num: number, account: string, name = `담당${num}`): Payee => ({ num, name, phone: `010-${num}`, bank: "신한은행", account, holder: "가", cut: false });
  const [A, B, C] = [payee(1, "110-1"), payee(2, "220-2"), payee(1, "330-3")];
  /** 화면(payments/request)이 주는 것: 계좌가 하나면 채워 주고, 여럿이면 비워 두고 고르게 한다 */
  const props = (list: Payee[], of = "가업체") => {
    const one = list.length === 1 ? list[0] : undefined;
    return { of, name: one?.name ?? "", phone: one?.phone ?? "", bank: one?.bank ?? "", account: one?.account ?? "", holder: one?.holder ?? "", cut: false, choices: one ? [] : list };
  };
  const pay = (list: Payee[], of?: string) => {
    const on = open(PayeeFields, props(list, of));
    const k = () => on.part(AccountFields)!.props.k as ReturnType<typeof useKeptAccount>;
    k().box.current = new Field(on.form) as unknown as HTMLElement; // 안에 든 부품(AccountFields)은 그리지 않으므로 자리를 직접 준다
    return {
      now: () => [k().val.account, on.field("pay_name").props.value], clash: () => k().clash?.account,
      pick: (num: number) => on.all().find((e) => e.type === "select")!.props.onChange({ target: { value: String(num) } }),
      type: (account: string) => k().setVal({ bank: "국민은행", account, holder: "나", of: "가업체" }),
      kept: () => groupsOf(on.form).flatMap(({ it }) => JSON.parse(JSON.stringify(keptOf(it, true) ?? []))) as NonNullable<ReturnType<typeof keptOf>>[],
      /** 되채운다. 넣지 못한 덩어리의 글을 돌려준다 */
      back: (kept: NonNullable<ReturnType<typeof keptOf>>[], sent: boolean) =>
        kept.filter((x) => groupsOf(on.form).find(({ g }) => g.key === x.key)!.g.put(x.orig, x.mine, x.open, sent) === null).map((x) => x.text),
    };
  };
  for (const [how, sent] of [["답이 끊겼을 때", true], ["다른 입력 오류로 거절됐을 때", false]] as const) {
    it(`${how}: 고른 계좌가 목록에서 없어졌으면 다시 채우지 않고 글로 남긴다. 담당자도 함께다`, () => {
      const a = pay([A, B]);
      a.pick(1);
      expect(a.now()).toEqual(["110-1", "담당1"]);
      const b = pay([C, B]);
      expect(b.back(a.kept(), sent)).toEqual([expect.stringContaining("110-1"), expect.stringContaining("담당1")]);
      expect(b.now()).toEqual(["", ""]);
      // 하나만 남았으면 그것이 채워진다
      const one = pay([C]);
      expect(one.back(a.kept(), sent)).toHaveLength(2);
      expect(one.now()).toEqual(["330-3", "담당1"]);
    });
    it(`${how}: 목록이 그대로면 고른 계좌도, 일부러 적은 다른 계좌도 그대로 돌아온다`, () => {
      const picked = pay([A, B]), typed = pay([A, B]);
      picked.pick(2);
      typed.type("999-9");
      const b = pay([A, B]), c = pay([A, B]);
      expect([...b.back(picked.kept(), sent), ...c.back(typed.kept(), sent)]).toEqual([]);
      expect([b.now()[0], c.now()[0], b.clash()]).toEqual(["220-2", "999-9", undefined]);
    });
    it(`${how}: 계좌가 하나인 업체에 일부러 적은 다른 계좌는 등록 계좌가 바뀌어도 남고, 새 등록 계좌를 알린다`, () => {
      const a = pay([A]);
      a.type("999-9");
      const b = pay([C]);
      expect(b.back(a.kept(), sent)).toEqual([]);
      expect([b.now()[0], b.clash()]).toEqual(["999-9", "330-3"]);
    });
  }
  it("답이 끊긴 사이 계좌 하나인 업체가 둘이 됐으면 처음 것을 말없이 두지 않고 고르게 한다", () => {
    const b = pay([A, B]);
    b.back(pay([A]).kept(), true);
    expect(b.now()).toEqual(["", ""]);
  });
});

describe("세금 구분 표의 키보드 자리", () => {
  type Btn = { type: unknown; props: Record<string, any> };
  function table(names: string[]) {
    const at: string[] = [];
    let draw: () => Btn[] = () => [];
    const buttons = () => draw().filter((e) => e.type === "button" && /(위로|아래로|삭제)$/.test(e.props["aria-label"] ?? ""));
    const dom = {
      closest: () => null,
      querySelectorAll: () => names.map((_, i) => ({
        querySelector: () => ({ focus: () => at.push(`${i}:칸`) }),
        querySelectorAll: () => buttons().slice(i * 3, i * 3 + 3).map((b, k) => ({ disabled: b.props.disabled, focus: () => at.push(`${i}:${"▲▼"[k]}`) })),
      })),
    };
    const on = mount(TaxRulesEditor, { rules: names.map((name): TaxRule => ({ id: name, name, mode: "none", formula: "" })) }, dom);
    draw = on.all as () => Btn[];
    return { ...on, at, press: (row: number, k: 0 | 1) => buttons()[row * 3 + k].props.onClick() };
  }
  it("▲▼ 로 옮기면 옮긴 줄의 같은 단추에 있고, 맨 끝에 닿아 꺼졌으면 반대쪽 단추에 있다", () => {
    const a = table(["가", "나", "다"]);
    a.press(2, 0);
    a.press(1, 0);
    a.press(0, 1);
    a.press(1, 1);
    expect(a.at).toEqual(["1:▲", "0:▼", "1:▼", "2:▲"]);
  });
  it("「그 값으로」로 표가 통째로 바뀌면 첫 칸에 있다", () => {
    const a = table(["가", "나"]);
    const rule = (name: string): TaxRule => ({ id: name, name, mode: "none", formula: "" });
    a.press(0, 1);
    a.update({ rules: [rule("가"), rule("다")] });
    a.at.length = 0;
    a.part(ClashNote)!.props.onTake();
    expect(a.at).toEqual(["0:칸"]);
  });
});
