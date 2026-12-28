"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { arrive, askPending, closeTable, dropLeft, fitsNew, leftRows, pendingRows, watchLeft, type KeptNew, type Vals } from "@/lib/rowKeep";
import { listen } from "./formDom";
import { TableLock } from "./TableLock";

const text = (v: Vals, adj: boolean) =>
  [[v.t1, v.t2].filter(Boolean).join(" ") || "분류 없음", v.price && `단가 ${v.price}`, `수량 ${v.qty || "없음"}`, `일 ${v.days || "없음"}`, v.exe && `실행가 ${v.exe}`, v.company && `업체명 ${v.company}`, v.remark && `비고 ${v.remark}`, adj && "조정"]
    .filter(Boolean).join(" · ");
const flashNow = () => (document.querySelector('[data-flash="error"]') ? "error" : document.querySelector('[data-flash="msg"]') ? "msg" : null);

/**
 * 적던 항목 가운데 이 표에 되살릴 자리가 없는 것(검색 조건에 가려짐·그사이 삭제됨·승인으로 잠김·조정 항목만 더할 수 있게 됨)과,
 * 보냈는데 저장됐는지 아직 모르는 것을 알린다(lib/rowKeep.ts).
 * 표보다 뒤에 놓는다: 항목들이 먼저 자기 것을 꺼내 갈 준비를 한 뒤에, 돌아온 안내(arrive)와 서버의 답(askPending)으로 무엇을 되살릴지 정한다
 */
export function KeptRowsNote({ filtered, canAdd, adjustOnly }: { filtered: boolean; canAdd: boolean; adjustOnly: boolean }) {
  const router = useRouter();
  const [left, setLeft] = useState<string[]>([]);
  /** 이미 등록된 새 항목인데 그 뒤에 고친 내용 */
  const [dups, setDups] = useState<string[]>([]);
  /** 채우면 조정 항목으로 바뀌는 새 항목이 있나 */
  const [turned, setTurned] = useState(false);
  /** 물었는데 답을 받지 못한 항목 수 */
  const [unknown, setUnknown] = useState(0);
  /** 저장됐는지 모르던 저장이 끝나 있었다 */
  const [found, setFound] = useState(false);
  const [asking, setAsking] = useState(false);
  const alive = useRef(false);

  const ask = useRef(async () => {});
  ask.current = async () => {
    if (!pendingRows().length) return setUnknown(0);
    setAsking(true);
    const saved = await askPending();
    if (!alive.current) return;
    setAsking(false);
    setUnknown(pendingRows().reduce((n, r) => n + r.lines.length + r.news.length, 0));
    if (!saved.size) return;
    setFound(true);
    router.refresh(); // 이 화면은 저장 전에 받았거나, 저장하지 못했다는 틀린 안내를 달고 있다
  };

  useEffect(() => {
    alive.current = true;
    const read = () => {
      const r = leftRows();
      setLeft([...r.lines.map((x) => text(x.vals, x.vals.adj)), ...r.news.filter((x) => !x.dup).map((x) => text(x.vals, x.adj))]);
      setDups(r.news.filter((x) => x.dup).map((x) => text(x.vals, x.adj)));
      setTurned(canAdd && r.news.some((k: KeptNew) => !k.dup && !fitsNew(k, adjustOnly)));
    };
    const off = watchLeft(read);
    arrive(flashNow());
    void ask.current();
    // 답을 못 받았으면 연결이 돌아오거나 이 창으로 돌아올 때 다시 묻는다
    const again = () => void ask.current();
    const offs = listen([[window, "online", again], [window, "focus", again]]);
    return () => {
      alive.current = false;
      off();
      offs();
      closeTable();
    };
  }, [canAdd, adjustOnly]);

  return (
    <>
      <TableLock />
      {found && <div className="flash msg" role="status" data-found-rows>앞서 누른 저장은 끝나 있었습니다. 저장된 내용을 표에 다시 불러왔습니다.</div>}
      {dups.length > 0 && (
        <div className="flash error" role="alert" data-dup-rows>
          <b>새 항목 {dups.length}개는 이미 등록되어 다시 채우지 않았습니다. 그 뒤에 고친 내용은 저장되지 않았을 수 있습니다.</b>
          <p>아래 내용을 보고, 필요하면 위 표에 등록된 항목에서 고쳐 주세요.</p>
          <ul>{dups.map((v, i) => <li key={i}>{v}</li>)}</ul>
          <button type="button" className="btn small" onClick={() => dropLeft(true)}>확인했으니 지우기</button>
        </div>
      )}
      {unknown > 0 && (
        <div className="flash error" role="alert" data-pending-rows>
          <b>앞서 저장을 누른 항목 {unknown}개가 저장됐는지 아직 확인하지 못했습니다.</b>
          <p>적은 내용은 이 창에 보관하고 있습니다. 확인되면 저장되지 않은 것만 표에 다시 채웁니다. 그 전에는 같은 내용을 다시 적지 마세요.</p>
          <button type="button" className="btn small" disabled={asking} onClick={() => void ask.current()}>{asking ? "확인 중" : "다시 확인"}</button>
        </div>
      )}
      {left.length > 0 && (
        <div className="flash error" role="alert" data-kept-rows>
          <b>앞서 적던 항목 {left.length}개를 표에 다시 채우지 못했습니다. 아직 저장되지 않았습니다.</b>
          {turned && <p>그사이 승인이 끝나 이 프로젝트에는 조정 항목만 더할 수 있습니다. 보통 항목으로 적던 것을 채우면 조정 항목으로 바뀌어 등록되므로 채우지 않았습니다.</p>}
          <p>{filtered ? "검색 조건에 가려진 항목이면, 지금 표에 적은 것을 먼저 저장한 뒤 위 「초기화」를 누르면 다시 채워집니다. " : ""}그사이 삭제됐거나 승인·페이먼트로 잠긴 항목이면 아래 내용을 보고 필요한 것을 다시 적어 주세요.</p>
          <ul>{left.map((v, i) => <li key={i}>{v}</li>)}</ul>
          <button type="button" className="btn small" onClick={() => dropLeft()}>확인했으니 지우기</button>
        </div>
      )}
    </>
  );
}
