/** 저장은 한 화면에서 한 번에 하나: 앞 저장이 끝나기 전에 다른 폼을 보내면 되채울 내용을 덮어썼다(components/FormKeeper) */
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { freeWaiting, markSending, sendingOf } from "@/components/FormKeeper";

const form = (): { dataset: DOMStringMap } => ({ dataset: {} });

describe("저장 중인 폼이 있으면 다른 저장 폼은 기다린다", () => {
  it("보낸 폼만 저장 중이고 나머지는 기다림이다", () => {
    const a = form(), b = form();
    expect(sendingOf([a, b])).toBeUndefined();
    markSending(a, [a, b]);
    expect(sendingOf([a, b])).toBe(a);
    expect([a.dataset.busy, b.dataset.busy]).toEqual(["1", "wait"]);
  });
  it("저장 중에는 풀리지 않고, 전송이 끝나면(ActionForm 이 표시를 뗌) 풀린다", () => {
    const a = form(), b = form();
    markSending(a, [a, b]);
    freeWaiting([a, b]);
    expect(b.dataset.busy).toBe("wait");
    delete a.dataset.busy;
    freeWaiting([a, b]);
    expect(b.dataset).toEqual({});
    expect(sendingOf([a, b])).toBeUndefined();
  });
  it("저장 중이던 폼이 화면에서 떨어지면(화면 이동·오류 화면) 풀린다", () => {
    const a = form(), b = form();
    markSending(a, [a, b]);
    freeWaiting([b]);
    expect(b.dataset).toEqual({});
  });
  it("기다림 표시만 남은 폼은 다른 폼의 저장을 막지 않는다", () => {
    const b = form();
    b.dataset.busy = "wait";
    expect(sendingOf([b])).toBeUndefined();
  });
});

describe("FormKeeper 가 이 규칙을 쓰는 곳", () => {
  const src = fs.readFileSync("src/components/FormKeeper.tsx", "utf8");
  it("보낸 폼 자리(lastSent)를 바꾸기 전에 저장 중인 폼이 있는지 보고 막는다", () => {
    expect(src).toMatch(/if \(sendingOf\(posts\(\)\)\) \{\s*e\.preventDefault\(\);\s*e\.stopImmediatePropagation\(\);\s*return;\s*\}[\s\S]*?markSending\(form, posts\(\)\);\s*lastSent = form;/);
  });
  it("전송이 끝났을 때와 폼이 화면에서 떨어졌을 때 모두 푼다", () => {
    expect(src.match(/freeWaiting\(posts\(\)\)/g)).toHaveLength(2);
  });
  it("저장 단추 모양은 data-busy 값과 상관없이 같다", () => {
    expect(fs.readFileSync("src/app/globals.css", "utf8")).toContain("form[data-busy] button[type=submit]");
  });
});
