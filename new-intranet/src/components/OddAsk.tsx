"use client";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { askEventYear, ODD_OK, oddLeft, oddMark } from "@/lib/oddValues";
import { AskDialog } from "./AskDialog";

/**
 * 이상한 값을 저장하기 전에 한 번 묻는 창(기준은 모두 lib/oddValues). 물을 글이 없으면 바로 go 를 부른다.
 * go 에 넘기는 표시는 본 글 그대로라, 저장이 다시 셈해 다른 글이 나오면 받지 않는다(askOdd).
 */
export function useOddAsk(yes = "그대로 저장") {
  const [open, setOpen] = useState<{ asks: readonly string[]; go: (mark: string) => void } | null>(null);
  return {
    ask: (asks: readonly string[], go: (mark: string) => void) => (asks.length ? setOpen({ asks, go }) : go("")),
    dialog: open && (
      <AskDialog title="확인해 주세요" busy={false} onClose={() => setOpen(null)}
        actions={<button type="button" className="btn primary" autoFocus onClick={() => { flushSync(() => setOpen(null)); open.go(oddMark(open.asks)); }}>{yes}</button>}>
        {open.asks.map((a) => <p key={a}>{a}</p>)}
      </AskDialog>
    ),
  };
}

/**
 * 폼 안에 두면 그 폼의 저장 단추를 누를 때 묻는다. 맞다고 하면 표시를 칸에 담고 같은 단추를 다시 눌러, 단추가 스스로 묻는 것(ConfirmButton)도 그대로 이어진다.
 * 빈 칸처럼 브라우저가 막는 것이 있으면 묻지 않는다: 답한 뒤에 거절당하지 않게 그 까닭부터 보인다.
 */
export function OddAsk({ asks }: { asks: (form: HTMLFormElement) => readonly string[] }) {
  const ok = useRef<HTMLInputElement>(null), now = useRef(asks);
  const { ask, dialog } = useOddAsk();
  const open = useRef(ask);
  useEffect(() => { now.current = asks; open.current = ask; }, [asks, ask]);
  useEffect(() => {
    const form = ok.current?.form;
    if (!form) return;
    const look = (e: MouseEvent) => {
      const b = (e.target as Element).closest?.("button");
      if (!b || b.form !== form || b.type !== "submit" || b.disabled || !form.matches(":valid")) return;
      const all = now.current(form);
      if (!ok.current || !oddLeft(all, ok.current.value).length) return;
      e.preventDefault();
      e.stopPropagation();
      open.current(all, (mark) => { ok.current!.value = mark; b.click(); });
    };
    form.addEventListener("click", look, true);
    return () => form.removeEventListener("click", look, true);
  }, []);
  return <><input ref={ok} type="hidden" name={ODD_OK} defaultValue="" />{dialog}</>;
}

/** 프로젝트 양식의 행사일. year: 서버의 올해(기기 시계가 틀려도 저장과 같은 글이 나오게), start·end: 저장된 행사일 */
export function EventYearAsk({ year, start, end }: { year: number; start: string; end: string }) {
  const of = (f: HTMLFormElement, name: string) => (f.elements.namedItem(name) as HTMLInputElement | null)?.value ?? "";
  return <OddAsk asks={(f) => askEventYear(of(f, "start_date"), of(f, "end_date"), year, { start, end })} />;
}
