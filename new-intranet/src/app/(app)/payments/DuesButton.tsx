"use client";

/**
 * 「선택 건 일괄 저장」 단추. 고른 것 가운데 이미 지급한 것으로 보는 건(rules.paidOut, 고르기 칸의 data-paid)이 있으면 몇 건인지 알리고 확인을 받는다:
 * 「모두 선택」으로 이번에 보낼 건만 고른 줄 알고 지난 지급일까지 바꾸지 않게.
 */
export function DuesButton() {
  return (
    <button className="btn small" type="submit"
      onClick={(e) => {
        const n = [...(e.currentTarget.form?.elements ?? [])].filter((x) => x instanceof HTMLInputElement && x.name === "pick" && x.checked && x.dataset.paid !== undefined).length;
        if (n && !window.confirm(`이미 지급한 것으로 보는 ${n}건이 들어 있습니다. 이 건의 지급예정일도 바꾸시겠습니까?\n바꾸지 않으려면 「취소」를 누르고 그 건의 선택을 풀어 주세요.`)) e.preventDefault();
      }}
    >
      선택 건 일괄 저장
    </button>
  );
}
