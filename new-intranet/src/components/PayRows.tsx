"use client";
import { useEffect, useRef, useState } from "react";
import { CategoryPicker } from "./CategoryPicker";
import { AmountFields } from "./AmountFields";

type C1 = { cate_num: number; cate_title: string };
type C2 = { NUM: number; CATE_NUM: string; SUBCATE_TIT: string };

const MAX = 30;
const KEEP = "p8payrows";

/**
 * 페이먼트 줄(실행가·업체까지)을 표로 여러 줄 한 번에 적는다 (사용자 요청 2026-11-27).
 * 처음에는 한 줄이고 「줄 추가」로 늘린다. 비워 둔 줄은 등록하지 않는다.
 * 줄마다 cate1·cate1_text·cate2·cate2_text·price·qty·days·execute·company·remark 를 정확히 하나씩 보낸다.
 */
export function PayRows({ cate1, cate2, first = 1 }: { cate1: C1[]; cate2: C2[]; first?: number }) {
  const [rows, setRows] = useState<number[]>(() => Array.from({ length: first }, (_, i) => i));
  const next = useRef(first);
  const body = useRef<HTMLTableSectionElement>(null);
  const focus = useRef(false);

  // 등록이 오류로 되돌아오면 적던 줄 수만큼 다시 만든다 (칸 내용은 FormKeeper 가 채운다)
  useEffect(() => {
    try {
      const n = Number(sessionStorage.getItem(KEEP) ?? 0);
      sessionStorage.removeItem(KEEP);
      if (new URLSearchParams(location.search).has("error") && n > first && n <= MAX) {
        setRows(Array.from({ length: n }, (_, i) => i));
        next.current = n;
      }
    } catch {
      /* 저장 공간을 못 쓰는 브라우저에서는 줄 수를 되살리지 못한다 */
    }
  }, [first]);

  // 「줄 추가」를 누르면 새 줄의 첫 칸으로 간다
  useEffect(() => {
    if (!focus.current) return;
    focus.current = false;
    body.current?.querySelector<HTMLSelectElement>("tr:last-child select")?.focus();
  }, [rows]);

  const keep = () => {
    try {
      sessionStorage.setItem(KEEP, String(rows.length));
    } catch {
      /* 위와 같다 */
    }
  };
  const add = () => {
    if (rows.length >= MAX) return;
    focus.current = true;
    const id = next.current++;
    setRows((r) => [...r, id]);
  };

  const many = rows.length > 1;
  return (
    <>
      <div className="tbl-wrap tbl-cyan entry-tbl pay-entry">
        <table>
          <thead>
            <tr><th>#</th><th>대분류</th><th>소분류</th><th>단가</th><th>수량</th><th>일</th><th>견적가</th><th>실행가</th><th>차익</th><th>업체명</th><th>비고</th>{many && <th>줄</th>}</tr>
          </thead>
          <tbody ref={body}>
            {rows.map((id, i) => (
              <tr key={id}>
                <td className="c">{i + 1}</td>
                <CategoryPicker cate1={cate1} cate2={cate2} idPrefix={`pr${id}`} bare optional={many} />
                <AmountFields withExecute bare optional={many} />
                <td><input name="company" list="partner-names" maxLength={500} aria-label="업체명" /></td>
                <td><input name="remark" maxLength={500} aria-label="비고" /></td>
                {many && (
                  <td className="c">
                    <button type="button" className="btn small" onClick={() => setRows((r) => r.filter((x) => x !== id))} aria-label={`${i + 1}번째 줄 빼기`}>빼기</button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="inline pay-entry-btns">
        <button type="button" className="btn" onClick={add} disabled={rows.length >= MAX}>줄 추가</button>
        <button className="btn primary" type="submit" onClick={keep}>등록</button>
      </div>
    </>
  );
}
