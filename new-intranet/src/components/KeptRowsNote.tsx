"use client";
import { useEffect, useState } from "react";
import { dropLeft, leftRows, watchLeft, type Vals } from "@/lib/rowKeep";

const text = (v: Vals) =>
  [[v.t1, v.t2].filter(Boolean).join(" ") || "분류 없음", v.price && `단가 ${v.price}`, `수량 ${v.qty || "없음"}`, `일 ${v.days || "없음"}`, v.exe && `실행가 ${v.exe}`, v.company && `업체명 ${v.company}`, v.remark && `비고 ${v.remark}`, v.adj && "조정"]
    .filter(Boolean).join(" · ");

/**
 * 새로고침 전에 적던 항목 가운데 이 표에 되살릴 자리가 없는 것(검색 조건에 가려짐·그사이 삭제됨·승인으로 잠김)을 알린다(lib/rowKeep.ts).
 * 표보다 뒤에 놓는다: 줄들이 먼저 자기 것을 꺼내 간 뒤에 남은 것을 읽는다
 */
export function KeptRowsNote({ filtered }: { filtered: boolean }) {
  const [left, setLeft] = useState<Vals[]>([]);
  useEffect(() => {
    const read = () => {
      const r = leftRows();
      setLeft([...r.lines, ...r.news].map((x) => x.vals));
    };
    read();
    return watchLeft(read);
  }, []);
  if (!left.length) return null;
  return (
    <div className="flash error" role="alert" data-kept-rows>
      <b>새로고침 전에 적던 항목 {left.length}개를 표에 다시 채우지 못했습니다. 아직 저장되지 않았습니다.</b>
      <p>{filtered ? "검색 조건에 가려진 항목이면, 지금 표에 적은 것을 먼저 저장한 뒤 위 「초기화」를 누르면 다시 채워집니다. " : ""}그사이 삭제됐거나 승인·페이먼트로 잠긴 항목이면 아래 내용을 보고 필요한 것을 다시 적어 주세요.</p>
      <ul>{left.map((v, i) => <li key={i}>{text(v)}</li>)}</ul>
      <button type="button" className="btn small" onClick={dropLeft}>확인했으니 지우기</button>
    </div>
  );
}
