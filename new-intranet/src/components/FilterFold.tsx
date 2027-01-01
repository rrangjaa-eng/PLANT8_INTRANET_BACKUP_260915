"use client";
import { useId, useState, type ReactNode } from "react";

/**
 * 휴대폰 폭에서 검색 조건을 접어 두는 단추와, 그 안에 접히는 검색 양식(children).
 * 진짜 단추(button)라 키보드(Tab·Enter·Space)와 화면 읽기로 쓸 수 있고, 펼침 상태(aria-expanded)를 알린다.
 * 예전엔 숨긴 체크 상자와 라벨로 CSS만 써서 키보드로 닿지 않았다.
 * PC 폭에서는 단추가 보이지 않고 양식은 늘 펴져 있다(.ff-body 는 상자를 만들지 않는다). 조건이 걸려 있으면 단추에 표시한다.
 */
export function FilterFold({ on, children }: { on: boolean; children: ReactNode }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="ff-row">
        <button type="button" className="ff-btn btn" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}>
          검색 조건{on ? <b> · 적용 중</b> : null}
        </button>
        {/* 표의 「정렬」 고르는 칸(SortPick)이 이 자리로 온다 */}
        <span className="ff-sort" />
      </div>
      <div id={id} className="ff-body" data-open={open || undefined}>
        {children}
      </div>
    </>
  );
}
