"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { KEYS } from "@/lib/lineMerge";
import { arrive, askAgain, askPending, busyLine, closeTable, dropLeft, fitsNew, leftRows, onRefresh, pendingCount, refreshed, watchLeft, watchLock, type KeptLine, type KeptNew } from "@/lib/rowKeep";
import { NEW_LINE_MAX } from "@/lib/rules";
import { listen } from "./formDom";
import { ROWS } from "./ActionForm";
import { TableLock } from "./TableLock";

const newText = ({ vals: v, name, adj }: KeptNew) =>
  ["새 항목", [v.t1 || name, v.t2].filter(Boolean).join(" ") || "분류 없음", v.price && `단가 ${v.price}`, `수량 ${v.qty || "없음"}`, `일 ${v.days || "없음"}`, v.exe && `실행가 ${v.exe}`, v.company && `업체명 ${v.company}`, v.remark && `비고 ${v.remark}`, adj && "조정"]
    .filter(Boolean).join(" · ");
/** 기존 항목: 어느 항목인지(저장된 분류·단가·업체명)와 고친 칸만 */
const lineText = ({ name, base, vals, own, cate }: KeptLine) =>
  `${[name || "분류 없음", !own && base.price && `단가 ${base.price}`, base.company].filter(Boolean).join(" · ")} → 고친 내용: ` +
  KEYS.filter((x) => !x.same(base, vals)).map((x) => (x.k === "cate" ? `대분류·소분류 ${cate || [vals.t1, vals.t2].filter(Boolean).join(" · ") || "없음"}` : `${x.label} ${x.show(vals) || "(빈칸)"}`)).join(" · ");
const flashNow = () => (document.querySelector('[data-flash="error"]') ? "error" : document.querySelector('[data-flash="msg"]') ? "msg" : null);
type Left = { text: string; why: string };

/**
 * 적던 항목 가운데 이 표에 되살릴 자리가 없는 것(검색 조건에 가려짐·그사이 삭제됨·승인으로 잠김·새 항목 자리 부족)과,
 * 보냈는데 저장됐는지 아직 모르는 것을 알린다(lib/rowKeep.ts).
 * 표보다 뒤에 놓는다: 항목들이 먼저 자기 것을 꺼내 갈 준비를 한 뒤에, 돌아온 안내(arrive)와 서버의 답(askPending)으로 무엇을 되살릴지 정한다
 */
export function KeptRowsNote({ form, filtered, canAdd, adjustOnly }: { form: string; filtered: boolean; canAdd: boolean; adjustOnly: boolean }) {
  const router = useRouter();
  const [left, setLeft] = useState<Left[]>([]);
  /** 보낸 지 너무 오래되어 등록됐는지 알 수 없는 새 항목 */
  const [olds, setOlds] = useState<string[]>([]);
  /** 저장됐는지 아직 모르는 항목 수 */
  const [unknown, setUnknown] = useState(0);
  /** 모르던 저장의 결과 */
  const [found, setFound] = useState("");
  const [asking, setAsking] = useState(false);
  const alive = useRef(false);

  // 저장 뒤 표를 새로 불러온다. 끝날 때까지 다른 항목에 적던 것을 지킨다(rowKeep refreshTable)
  const [loading, start] = useTransition();
  const was = useRef(false);
  useEffect(() => onRefresh(() => start(() => router.refresh())), [router]);
  useEffect(() => {
    if (was.current && !loading) refreshed();
    was.current = loading;
  }, [loading]);

  const ask = useRef(async () => {});
  ask.current = async () => {
    askAgain();
    if (!pendingCount()) return void (await askPending()); // 물을 것이 없는 것(삭제 등)만 남았으면 조용히 정리한다
    setAsking(true);
    const r = await askPending();
    if (!alive.current) return;
    setAsking(false);
    const back = r.back ? `${r.saved ? "" : "앞서 누른 저장을 확인했습니다. "}항목 ${r.back}개는 저장되지 않아 적던 내용을 되살렸습니다. 확인하고 다시 저장해 주세요.` : "";
    if (r.saved || back) setFound([r.saved && `앞서 누른 저장을 확인했습니다. 항목 ${r.saved}개는 저장이 끝나 있어 표를 새로 불러옵니다.`, back].filter(Boolean).join(" "));
    if (r.ids.size) start(() => router.refresh()); // 이 화면은 저장 전에 받았거나, 저장하지 못했다는 틀린 안내를 달고 있다
  };

  const read = useRef(() => {});
  read.current = () => {
    const r = leftRows();
    const news = r.news.filter((k) => !k.old);
    setLeft([
      ...r.lines.map((l) => ({ text: lineText(l), why: busyLine(l.num) ? "지금 표의 이 항목에 다른 내용을 적고 있습니다. 그것을 저장하거나 되돌리면 채웁니다" : filtered ? "검색 조건에 가려졌거나, 그사이 삭제·승인·페이먼트로 고칠 수 없게 된 항목입니다" : "그사이 삭제됐거나 승인·페이먼트로 고칠 수 없게 된 항목입니다" })),
      ...news.map((k) => ({ text: newText(k), why: !canAdd ? "승인이 끝나 새 항목을 더할 수 없습니다" : !fitsNew(k, adjustOnly) ? "승인이 끝나 조정 항목만 더할 수 있습니다. 채우면 조정 항목으로 바뀌므로 채우지 않았습니다" : `새 항목 자리 ${NEW_LINE_MAX}개가 찼습니다. 등록하거나 「빼기」를 눌러 자리가 나면 채웁니다` })),
    ]);
    setOlds(r.news.filter((k) => k.old).map(newText));
    setUnknown(pendingCount());
    // 적던 항목이 표에서 사라졌으면 떠날까요 물음도 다시 센다
    window.dispatchEvent(new CustomEvent(ROWS, { detail: form }));
  };
  useEffect(() => read.current(), [filtered, canAdd, adjustOnly]);

  // 표가 열리고 닫히는 것은 화면이 처음 그려질 때와 떠날 때뿐이다: 승인 상태가 바뀌어 다시 그려진 것을 닫힌 것으로 보면 사라진 항목에 적던 것을 버린다
  useEffect(() => {
    alive.current = true;
    const off = watchLeft(() => read.current());
    arrive(flashNow());
    void ask.current();
    // 답을 못 받았으면 연결이 돌아오거나 이 창으로 돌아올 때 다시 묻는다
    const again = () => void ask.current();
    const clear = () => setFound("");
    const offs = listen([[window, "online", again], [window, "focus", again], [window, "input", clear]]);
    const offLock = watchLock(clear);
    return () => {
      alive.current = false;
      off();
      offs();
      offLock();
      closeTable();
    };
  }, []);

  return (
    <>
      <TableLock />
      {found && <div className="flash msg" role="status" data-found-rows>{found}</div>}
      {olds.length > 0 && (
        <div className="flash error" role="alert" data-old-rows>
          <b>새 항목 {olds.length}개는 저장을 누른 지 하루가 지나 등록됐는지 알 수 없습니다.</b>
          <p>위 표에 있는지 확인하고, 없으면 아래 내용을 보고 다시 적어 주세요.</p>
          <ul>{olds.map((v, i) => <li key={i}>{v}</li>)}</ul>
          <button type="button" className="btn small" onClick={() => dropLeft(true)}>확인했으니 지우기</button>
        </div>
      )}
      {unknown > 0 && (
        <div className="flash error" role="alert" data-pending-rows>
          <b>앞서 저장을 누른 항목 {unknown}개가 저장됐는지 {asking ? "확인하고 있습니다." : "아직 확인하지 못했습니다."}</b>
          <p>적은 내용은 이 창에 보관하고 있습니다. 확인되면 저장되지 않은 것만 표에 다시 채웁니다. 그 전에는 같은 내용을 다시 적지 마세요.</p>
          <button type="button" className="btn small" disabled={asking} onClick={() => void ask.current()}>{asking ? "확인 중" : "다시 확인"}</button>
        </div>
      )}
      {left.length > 0 && (
        <div className="flash error" role="alert" data-kept-rows>
          <b>앞서 적던 항목 {left.length}개를 표에 채우지 못했습니다. 아직 저장되지 않았습니다.</b>
          {filtered && <p>검색 조건에 가려진 항목이면, 지금 표에 적은 것을 먼저 저장한 뒤 위 「초기화」를 누르면 다시 채워집니다.</p>}
          <ul>{left.map((v, i) => <li key={i}>{v.text}<br /><span className="muted">{v.why}.</span></li>)}</ul>
          <button type="button" className="btn small" onClick={() => dropLeft()}>확인했으니 지우기</button>
        </div>
      )}
    </>
  );
}
