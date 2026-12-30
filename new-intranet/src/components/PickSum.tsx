"use client";
import { useEffect, useState } from "react";
import { won } from "@/lib/money";
import { groupPickProblem } from "@/lib/rules";

const boxes = (formId: string) => [...document.querySelectorAll<HTMLInputElement>(`#${formId} input[type="checkbox"][name="line"]:enabled`)];

/**
 * 항목을 고르는 동안 화면 아래 자리(RowToasts)에 붙어 다닌다. 「그룹페이먼트」 단추도 함께 있고, 그동안 맨 아래 단추 줄의 같은 단추는 숨긴다(CSS).
 * 그룹페이먼트로 묶을 항목을 고르는 동안: 고른 항목의 수와 실행가 합계, 「같은 업체 모두 고르기」.
 * 합계는 저장된 실행가로 센다(페이먼트가 저장된 값으로 만들어지므로). rev: 표가 새로 그려질 때 다시 세려고 받는 값.
 */
export function PickSum({ formId, rev }: { formId: string; rev: string }) {
  const [s, setS] = useState<{ n: number; sum: number; cos: string[]; more: number }>({ n: 0, sum: 0, cos: [], more: 0 });
  useEffect(() => {
    const read = () => {
      const all = boxes(formId), on = all.filter((x) => x.checked);
      const cos = [...new Set(on.map((x) => x.dataset.co ?? ""))];
      setS({
        n: on.length,
        sum: on.reduce((a, x) => a + Number(x.dataset.exe ?? 0), 0),
        cos,
        more: cos.length === 1 && cos[0] ? all.filter((x) => !x.checked && x.dataset.co === cos[0]).length : 0,
      });
    };
    read();
    const form = document.getElementById(formId);
    form?.addEventListener("change", read);
    window.addEventListener("pageshow", read); // 뒤로 가기로 돌아오면 브라우저가 체크를 되살리며 알리지 않는다
    return () => { form?.removeEventListener("change", read); window.removeEventListener("pageshow", read); };
  }, [formId, rev]);
  const all = () => {
    for (const x of boxes(formId)) if (x.dataset.co === s.cos[0]) x.checked = true;
    document.getElementById(formId)?.dispatchEvent(new Event("change", { bubbles: true }));
  };
  if (!s.n) return null;
  return (
    <div className="pick-sum">
      <span role="status">선택한 항목 <b>{s.n}건</b> · 실행가 합계 <b>{won(s.sum)}원</b>
      {s.cos.length > 1 && <span className="warn-text"> · 업체가 {s.cos.length}곳이라 묶을 수 없습니다</span>}</span>
      {s.more > 0 && <button type="button" className="btn small" onClick={all}>같은 업체 모두 선택 (+{s.more})</button>}
      <button className="btn small primary" type="submit" form={formId} disabled={!!groupPickProblem(s.cos)} title="체크한 항목을 한 페이먼트로 묶습니다">그룹페이먼트</button>
    </div>
  );
}
