/** 실행가 화면의 결과 안내 합치기와, 화면에서 빠진 줄에 적던 내용의 글 (lib/lineNotes, lib/lineMerge) */
import { describe, expect, it } from "vitest";
import { nextToast, NO_TOAST } from "@/lib/lineNotes";
import { tellRow, type Vals } from "@/lib/lineMerge";

const FREE = " 팀장 승인을 풀었습니다. 팀장이 다시 승인해야 합니다.";
const BOUND = "이 항목이 묶인 페이먼트(P.NO 3)를 열면 금액 칸이 다시 채워집니다. 확인하고 저장해야 합니다.";

describe("결과 안내 합치기", () => {
  it("새 결과가 앞 결과를 바꾼다", () => {
    const a = nextToast(NO_TOAST, { ok: false, msg: "지워진 항목입니다." }, FREE);
    expect(nextToast(a, { ok: true, msg: "저장했습니다." }, FREE)).toMatchObject({ ok: true, msg: "저장했습니다.", notes: [] });
  });
  it("팀장 승인을 푼 안내는 다음 성공·실패에 덮이지 않고, 같은 말은 한 번만 남는다", () => {
    const a = nextToast(NO_TOAST, { ok: true, msg: "등록했습니다." + FREE }, FREE);
    expect(a).toMatchObject({ msg: "등록했습니다.", notes: [FREE.trim()] });
    const b = nextToast(a, { ok: true, msg: "바로 아래에 복사했습니다." + FREE }, FREE);
    expect(b).toMatchObject({ msg: "바로 아래에 복사했습니다.", notes: [FREE.trim()] });
    expect(nextToast(b, { ok: false, msg: "복사할 수 없습니다. 다시 확인해 주세요." }, FREE)).toMatchObject({ ok: false, msg: "복사할 수 없습니다. 다시 확인해 주세요.", notes: [FREE.trim()] });
  });
  it("항목 수정은 묶인 페이먼트 안내도 남긴다", () => {
    const a = nextToast(NO_TOAST, { ok: true, msg: `저장했습니다.${FREE} ${BOUND}` }, FREE, true);
    expect(a).toMatchObject({ msg: "저장했습니다.", notes: [FREE.trim(), BOUND] });
    expect(nextToast(a, { ok: true, msg: "저장했습니다." }, FREE, true).notes).toEqual([FREE.trim(), BOUND]);
  });
  it("정렬 중 복사 안내처럼 남길 것이 아닌 뒷말은 결과와 함께 있다가 바뀐다", () => {
    expect(nextToast(NO_TOAST, { ok: true, msg: "복사했습니다. 기본 순서에서는 원본 바로 아래에 있습니다." }, FREE)).toMatchObject({ msg: "복사했습니다. 기본 순서에서는 원본 바로 아래에 있습니다.", notes: [] });
  });
});

describe("빠진 줄에 적던 내용", () => {
  const was: Vals = { c1: 1, t1: "", t2: "운송비", price: "1,000", qty: "1", days: "1", exe: "500", company: "가", remark: "", adj: false };
  it("고친 칸만, 지운 칸은 빈칸으로", () => {
    expect(tellRow("3번째 운송비", was, { ...was, exe: "700", company: "", remark: "오후 배차" }, () => "운영")).toBe("「3번째 운송비」 항목: 실행가 700, 업체명 (빈칸), 비고 오후 배차");
    expect(tellRow("3번째 운송비", was, { ...was, price: "1000" }, () => "운영")).toBe("");
  });
});
