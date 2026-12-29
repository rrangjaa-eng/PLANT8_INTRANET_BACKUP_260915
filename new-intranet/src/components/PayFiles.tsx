"use client";
/**
 * 페이먼트의 증빙 칸. 올리기·제외·종류 바꾸기는 그 자리에서 바로 저장된다(페이먼트 「저장」과 따로).
 *   - 파일 칸·종류 칸은 form="" 로 페이먼트 양식에서 떼어 둔다: 저장 때 파일이 함께 실려 가지 않고(저장 요청은 1MB 까지),
 *     「저장하지 않은 내용」 경고에도 걸리지 않는다.
 *   - 화면을 새로 부르지 않는다(router.refresh 금지). 숨은 값(_ver·결재 지문)만 새로워지고 금액·계좌 칸은 옛 값 그대로라,
 *     남이 고친 것을 덮거나 보지 못한 값을 승인하게 된다. 승인하려면 「새로 불러오기」로 화면을 통째로 다시 연다.
 *   - 목록은 늘 서버가 답한 것만 쓴다. 답을 못 받았으면 다시 읽는다(됐는데 안 됐다고 보이지 않게).
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { askAdd, callFiles, cancelFile, CANCELLED, failedJob, fullMsg, roomMsg, sendFile, type CallReply } from "@/lib/fileClient";
import { FILE_ACCEPT, FILE_KEEP_YEARS, FILE_KINDS, filesSeen, MAX_FILE_MB, maxFiles, showBytes, type FileView } from "@/lib/fileKinds";
import { filesHold, holdLabel } from "@/lib/filesHold";
import { josa } from "@/lib/josa";
import { holdLeave } from "@/lib/unsaved";
import { newOnceToken } from "@/lib/onceToken";
import { FileViewer } from "./FileViewer";

const STALE = "증빙이 바뀌었습니다. 승인하려면 화면을 새로 불러와 내용을 확인해 주세요.";
const LEFT = "이 화면을 떠나 올리지 않았습니다.";
type Job = {
  key: number; file: File; name: string;
  /** 다시 올려도 같은 번호: 답만 못 받은 것이면 서버가 알아보고 두 번 붙이지 않는다 */ token: string;
  error?: string; /** 그대로 다시 올려 볼 만한 실패 */ again?: boolean; /** 됐을 수도 있다 */ unknown?: boolean;
  /** 그사이 승인이 나 서버가 되물었다 */ late?: boolean; /** 첨부하면 뺄 수 없음을 안다 */ lateOk?: boolean;
  /** 지우기 전에 목록을 다시 읽는 중 */ checking?: boolean;
};
type Props = { /** 올릴 곳: "pay=12" 또는 "pro=3&line=4&line=5" */ target: string; pay?: number; files: FileView[]; canAdd: boolean; /** 제외·종류 바꾸기 */ canEdit: boolean; /** 이 화면에 승인 단추가 있는가 */ approving?: boolean };
/** 어느 양식이든 저장하는 중이면 증빙을 바꾸지 않는다: 저장이 끝나면 화면이 다시 그려져, 그사이 고른 파일이 말없이 사라진다(data-busy 는 FormKeeper 가 단다) */
const sending = () => {
  if (!document.querySelector("form[data-busy]")) return false;
  window.alert("저장하는 중이라 증빙을 바꾸지 않았습니다. 저장이 끝난 뒤 다시 해 주세요.");
  return true;
};
const pasted = (i: number) => {
  const d = new Date(), z = (n: number) => String(n).padStart(2, "0");
  return `붙여넣은 그림 ${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}${i ? `-${i + 1}` : ""}.png`;
};

/** 올릴 곳이 바뀌면(다른 페이먼트로 옮김, 새로 쓴 것을 저장) 새 칸으로 시작한다. Next 는 주소의 물음표 뒤만 바뀌면 같은 부품을 이어 쓴다 */
export function PayFiles(p: Props) {
  return <Box key={p.target} {...p} />;
}

function Box({ target, pay, files, canAdd, canEdit: could, approving }: Props) {
  /** 화면을 연 뒤 승인이 난 것을 올리다 알았다: 그때부터 뺄 수 없는 화면으로 다룬다 */
  const [locked, setLocked] = useState(false);
  const canEdit = could && !locked;
  const [list, setList] = useState(files);
  const [jobs, setJobs] = useState<Job[]>([]);
  /** 지금 올리는 파일. 나머지는 차례를 기다린다 */
  const [now, setNow] = useState<number>();
  const [err, setErr] = useState("");
  const [say, setSay] = useState("");
  const [view, setView] = useState<number>();
  const [over, setOver] = useState(false);
  const [saving, setSaving] = useState<{ id: number; kind?: string }>();
  const alive = useRef(true);
  const running = useRef(false);
  /** 「취소」를 누른 파일 */
  const dropped = useRef(new Set<number>());
  const ctl = useRef<AbortController>(null);
  // 올리기·제외·종류 바꾸기·다시 읽기는 하나씩 차례로 한다: 답(목록 전체)이 뒤바뀐 차례로 와서 옛 목록이 새 목록을 덮지 않게
  const turn = useRef<Promise<unknown>>(Promise.resolve());
  const inTurn = useCallback((fn: () => Promise<CallReply>) => {
    const p = turn.current.then(async (): Promise<CallReply> => {
      if (!alive.current) return { ok: false }; // 화면을 떠났으면 남은 차례는 하지 않는다
      const r = await fn();
      if (r.ok && r.files && alive.current) setList(r.files);
      return r;
    });
    turn.current = p.catch(() => {});
    return p;
  }, []);
  const read = useCallback(() => inTurn(() => callFiles(`/files?${target}`)), [inTurn, target]);
  const seq = useRef(0);
  const box = useRef<HTMLElement>(null);
  const addBtn = useRef<HTMLButtonElement>(null);
  const picks = useRef<HTMLInputElement>(null);
  const shot = useRef<HTMLInputElement>(null);

  // 떠나면 올리던 것을 멈추고 서버에도 취소를 알린다(이미 받은 파일이 떠난 뒤 붙지 않게)
  const sent = useRef<Job[]>([]);
  sent.current = jobs.filter((j) => j.unknown || j.key === now);
  /** 브라우저가 떠난 화면을 그대로 두었다가 뒤로 가기로 되살린 횟수 */
  const [back, setBack] = useState(0);
  useEffect(() => {
    alive.current = true;
    const drop = () => {
      ctl.current?.abort();
      for (const j of sent.current) void cancelFile(j.token);
      sent.current = [];
    };
    // 브라우저는 떠난 화면을 그대로 두었다가 뒤로 가기로 되살리기도 한다. 떠난 것으로 끝내 두어, 돌아왔을 때 기다리던 파일이 이어 올라가지 않게 한다
    const hide = () => {
      drop();
      setJobs((x) => x.map((j) => (j.error ? j : { ...j, ...failedJob(j, { ok: false, msg: LEFT, again: true }) })));
    };
    const show = (e: PageTransitionEvent) => e.persisted && setBack((n) => n + 1);
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", show);
    return () => {
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", show);
      alive.current = false;
      drop();
    };
  }, [target]);
  // 화면이 처음 떴을 때(뒤로 가기는 옛 화면을 보인다)와 서버가 다시 그렸을 때. 서버가 그린 목록은 그사이 올린 것보다 옛것일 수 있어,
  // 바꿀 수 있는 화면에서는 그대로 쓰지 않고 차례를 기다려 지금 목록을 읽는다
  useEffect(() => {
    setErr("");
    setLocked(false);
    if (canAdd) void read();
    else setList(files);
  }, [files, canAdd, read]);
  // 되살아난 화면은 떠날 때의 목록을 보인다: 지금 목록을 읽는다
  useEffect(() => {
    if (back && (canAdd || pay)) void read();
  }, [back, canAdd, pay, read]);

  /** 화면을 그릴 때의 증빙과 지금 증빙이 다른가. 다르면 승인 단추의 결재 지문이 옛것이다 */
  const touched = filesSeen(list) !== filesSeen(files);
  const max = maxFiles(!!pay);
  const busy = jobs.some((j) => !j.error);
  const wait = busy || !!saving;
  const failed = jobs.some((j) => j.error);
  const room = max - list.length - jobs.filter((j) => !j.error).length;
  const full = room <= 0;
  const FULL = fullMsg(canEdit);

  // 올리거나 제외·종류를 바꾸는 중이거나 못 올린 파일이 있으면 페이먼트를 저장하지 않는다(증빙이 빠진 채 올라가지 않게). 브라우저가 이 말을 단추 곁에 띄운다
  const why = busy ? "증빙을 올리는 중입니다. 다 올라간 뒤 다시 눌러 주세요." : saving ? "증빙을 바꾸는 중입니다. 잠시 뒤 다시 눌러 주세요." : failed ? "올리지 못한 증빙이 있습니다. 다시 올리거나 지운 뒤 눌러 주세요." : "";
  const lose = busy ? "증빙을 올리는 중입니다. 이 화면을 떠나면 올리던 파일이 첨부되지 않습니다." : saving ? "증빙을 바꾸는 중입니다. 이 화면을 떠나면 바뀌지 않을 수 있습니다." : failed ? "올리지 못한 증빙이 있습니다. 이 화면을 떠나면 그 파일은 첨부되지 않습니다." : "";
  useLayoutEffect(() => filesHold.set(why || (touched ? STALE : ""), !!why), [why, touched]);
  useEffect(() => () => filesHold.set(""), []);
  useLayoutEffect(() => {
    filesHold.setSeen(filesSeen(list));
    return () => filesHold.setSeen();
  }, [list]);
  useEffect(() => (lose ? holdLeave(lose) : undefined), [lose, back]); // 떠나겠다고 답하면 등록이 비워진다(passLeave). 돌아왔으면 다시 등록한다

  const tooLate = (name: string) => `${name}${josa(name, "은는")} 이미 첨부되어 취소하지 못했습니다. 증빙 목록에서 확인해 주세요.`;
  /**
   * 올리지 못한 파일을 지운다. 됐는지 모르는 것은 서버에서도 취소해 뒤늦게 붙지 않게 한다. 앞 파일이 올라가는 동안에도 기다리지 않고 바로 보낸다.
   * 이미 붙었으면 목록에 보인 뒤에 지운다: 붙은 줄 모르고 저장하지 않게
   */
  const forget = async (j: Job) => {
    if (j.checking) return;
    if (j.unknown) {
      const mark = (m: Partial<Job>) => setJobs((x) => x.map((y) => (y.key === j.key ? { ...y, ...m } : y)));
      mark({ checking: true });
      const r = await cancelFile(j.token);
      const at = r.attached && alive.current ? await read() : r;
      if (!alive.current) return;
      // 거절이든 끊김이든 「취소됐다」는 답을 받은 때만 지운다
      if (!at.ok) return mark({ checking: false, error: `취소되었는지 확인하지 못해 지우지 않았습니다. ${at.msg ?? ""}`.trim() });
      if (r.attached) setErr(tooLate(j.name));
      else setSay(`${j.name}${josa(j.name, "을를")} 취소했습니다.`);
    }
    setJobs((x) => x.filter((y) => y.key !== j.key));
  };
  /** 올리기를 멈춘 파일: 다시 올리지 않게 적어 두고 바로 지운다 */
  const stop = (j: Job) => {
    setJobs((x) => x.map((y) => (y.key === j.key ? { ...y, ...failedJob(j, { ok: false, msg: CANCELLED, again: true }) } : y)));
    return forget(j);
  };
  const stopRef = useRef(stop);
  stopRef.current = stop;

  // 하나씩 차례로 올린다
  const done = useRef("");
  useEffect(() => {
    if (running.current) return;
    const job = jobs.find((j) => !j.error);
    const before = done.current;
    done.current = "";
    if (!job) return;
    running.current = true;
    const c = (ctl.current = new AbortController());
    setNow(job.key);
    // 앞 파일의 「첨부했습니다」가 읽히기 전에 지워지지 않게 이어 말한다
    setSay(`${before} ${job.name} 올리는 중입니다.`.trim());
    inTurn(() => sendFile(target, job, c.signal)).catch((): CallReply => ({ ok: false, unknown: true, again: true })).then((r) => {
      running.current = false;
      ctl.current = null;
      if (!alive.current) return;
      setNow(undefined);
      const drop = dropped.current.delete(job.key);
      if (r.ok && r.files) {
        if (drop) setErr(tooLate(job.name));
        done.current = `${job.name}${josa(job.name, "을를")} 첨부했습니다.`;
        setSay(done.current);
        setJobs((x) => x.filter((j) => j.key !== job.key));
      } else if (drop) void stopRef.current({ ...job, unknown: job.unknown || r.unknown });
      else {
        setJobs((x) => x.map((j) => (j.key === job.key ? { ...j, ...failedJob(j, r) } : j)));
        if (r.late) setLocked(true);
        void read(); // 답만 못 받고 올라갔을 수 있다. 개수 한도에 걸렸으면 다른 창에서 올린 것이 보인다
      }
    });
  }, [jobs, target, inTurn, read]);

  const retry = (j: Job) => {
    if (j.checking || sending()) return;
    // 이미 올라간 파일일 수 있으면 자리가 없어도 보낸다(서버가 같은 번호를 알아본다)
    if (full && !j.unknown) return setErr(FULL);
    if (j.late && !window.confirm(askAdd([j.name]))) return;
    setErr("");
    setJobs((x) => x.map((y) => (y.key === j.key ? { ...y, error: undefined, again: undefined, late: undefined, lateOk: y.lateOk || j.late } : y)));
  };
  /** 올리기 취소. 지금 올리는 것은 연결부터 끊고 끝난 뒤 지운다(서버에도 바로 알린다). 차례를 기다리던 것은 바로 지운다 */
  const cancel = (j: Job) => {
    if (j.key !== now) return void stop(j);
    dropped.current.add(j.key);
    ctl.current?.abort();
  };

  /** how: 고르기는 바로, 끌어다 놓기·붙여넣기는 제외할 수 없는 화면이면 물어보고 넣는다 */
  const add = (all: File[], how: "pick" | "drop" | "paste") => {
    if (!all.length || sending()) return;
    setErr(roomMsg(!!pay, canEdit, room, all.length));
    const put = all.slice(0, Math.max(0, room)).map((file, i) => ({ file, name: how === "paste" && /^image\.\w+$/.test(file.name) ? pasted(i) : file.name }));
    if (!put.length || (how !== "pick" && !canEdit && !window.confirm(askAdd(put.map((f) => f.name))))) return;
    setJobs((x) => [...x, ...put.map((f) => ({ ...f, key: ++seq.current, token: newOnceToken(), lateOk: !canEdit }))]);
  };
  const addRef = useRef(add);
  addRef.current = add;

  // 화면 어디에 놓아도 첨부된다. 막지 않으면 브라우저가 그 파일을 열어 적던 내용이 사라진다. 붙여넣기는 글자 칸에 글자를 붙이는 중이면 건드리지 않는다
  useEffect(() => {
    // 화면 안의 사진·링크를 끌면 브라우저가 그것도 파일이라고 한다: 이미 있는 증빙이 한 번 더 붙지 않게 가른다
    let inner = false;
    const start = () => void (inner = true);
    const end = () => void (inner = false);
    const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
    const drag = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = canAdd && !inner ? "copy" : "none";
      setOver(canAdd && !inner);
    };
    const leave = (e: DragEvent) => {
      if (!e.relatedTarget) setOver(false);
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setOver(false);
      if (canAdd && !inner) addRef.current([...(e.dataTransfer?.files ?? [])], "drop");
    };
    const paste = (e: ClipboardEvent) => {
      const got = [...(e.clipboardData?.files ?? [])];
      if (!canAdd || !got.length) return;
      const typing = (e.target as Element | null)?.closest?.("input, textarea, [contenteditable]");
      if (typing && e.clipboardData?.types.includes("text/plain")) return; // 엑셀은 글자와 그림을 함께 복사한다
      e.preventDefault();
      addRef.current(got, "paste");
    };
    window.addEventListener("dragstart", start, true);
    window.addEventListener("dragend", end, true);
    window.addEventListener("pointerdown", end, true); // 끌던 것이 화면에서 사라지면 dragend 가 오지 않는다
    window.addEventListener("dragover", drag);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    document.addEventListener("paste", paste);
    return () => {
      window.removeEventListener("dragstart", start, true);
      window.removeEventListener("dragend", end, true);
      window.removeEventListener("pointerdown", end, true);
      window.removeEventListener("dragover", drag);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
      document.removeEventListener("paste", paste);
    };
  }, [canAdd]);

  // 누른 단추(제외·취소·다시 올리기·지우기)가 화면에서 사라지면 초점을 다음 자리로, 없으면 「파일 첨부」로 옮긴다(그사이 다른 곳을 눌렀으면 두지 않는다)
  const left = useRef<{ from: Element; next: string }>(null);
  useEffect(() => {
    const o = left.current;
    if (!o || o.from.isConnected) return;
    left.current = null;
    if (document.activeElement && document.activeElement !== document.body) return;
    const to = box.current?.querySelector<HTMLElement>(o.next);
    (to ?? addBtn.current)?.focus({ preventScroll: true });
    if (to) left.current = { from: to, next: o.next }; // 옮겨 간 단추도 곧 사라질 수 있다(다시 올리기 → 취소 → 다 올라감)
  }, [list, jobs, saving]); // 단추는 이 셋이 바뀔 때만 사라진다
  const jobClick = (e: React.MouseEvent, j: Job, fn: () => unknown) => {
    left.current = { from: e.currentTarget, next: `[data-job="${j.key}"] button` };
    fn();
  };

  /** kind 가 있으면 종류 바꾸기, 없으면 제외 */
  const edit = async (f: FileView, kind?: string, from?: Element) => {
    if (saving || kind === f.kind || sending()) return;
    if (!kind && !window.confirm(`「${f.name}」${josa(f.name, "을를")} 증빙에서 제외하시겠습니까?`)) return;
    setErr("");
    setSaving({ id: f.id, kind });
    if (from) left.current = { from, next: `[data-off="${list[list.findIndex((x) => x.id === f.id) + 1]?.id}"]` };
    const r = await inTurn(() => callFiles(`/files/${f.id}?${target}${kind ? `&kind=${encodeURIComponent(kind)}` : ""}`, { method: kind ? "PATCH" : "DELETE" }));
    // 실패했으면 지금 목록을 다시 읽는다. 답을 못 받은 것이면 목록을 보고 바뀌었는지 안다. 서버가 안 된다고 한 것은 그 말을 그대로 보인다
    const at = r.ok ? r.files : alive.current ? (await read()).files : undefined;
    if (!alive.current) return;
    setSaving(undefined);
    const x = at?.find((y) => y.id === f.id);
    if (at && (r.ok || r.unknown) && (kind ? x?.kind === kind : !x)) setSay(kind ? `${f.name}의 증빙 종류를 ${kind}${josa(kind, "으로")} 바꿨습니다.` : `${f.name}${josa(f.name, "을를")} 증빙에서 제외했습니다.`);
    else setErr(r.msg || "저장하지 못했습니다. 다시 눌러 주세요.");
  };
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    add([...(e.target.files ?? [])], "pick");
    e.target.value = ""; // 같은 파일을 다시 골라도 올라가게
  };

  if (!canAdd && !list.length) return null;
  return (
    <section ref={box} className={over ? "wide pf noprint over" : "wide pf noprint"} aria-label="증빙">
      <div className="pf-head">
        <b>증빙{list.length ? ` ${list.length}개` : ""}</b>
        {canAdd && (
          <>
            <button ref={addBtn} type="button" className="btn small" aria-disabled={full || undefined} onClick={() => !full && picks.current?.click()}>파일 첨부</button>
            <button type="button" className="btn small pf-shot" aria-disabled={full || undefined} onClick={() => !full && shot.current?.click()}>사진 찍기</button>
            <input ref={picks} form="" type="file" hidden multiple accept={FILE_ACCEPT} onChange={pick} aria-label="증빙 파일" />
            <input ref={shot} form="" type="file" hidden accept="image/*" capture="environment" onChange={pick} aria-label="증빙 사진 찍기" />
            {/* 화면에 보이는 증빙의 지문: 저장할 때 서버가 지금 붙은 것과 견준다 */}
            <input type="hidden" name="_files" value={filesSeen(list)} />
            {why && <input ref={(el) => el?.setCustomValidity(why)} type="checkbox" className="sr pf-hold" tabIndex={-1} aria-label={holdLabel(why)} checked={false} onChange={() => {}} />}
          </>
        )}
        {canAdd && <small className="muted pf-tip"><span className="pf-drop">파일을 화면에 끌어다 놓거나 캡처를 붙여넣기(Ctrl+V) 해도 됩니다. </span>PDF·사진, 한 개 {MAX_FILE_MB}MB·{max}개까지, {FILE_KEEP_YEARS}년 보관{pay ? "" : ". 저장하기 전에는 같은 항목을 다시 골랐을 때만 남아 있습니다."}</small>}
      </div>
      {canAdd && !canEdit && <small className="muted">승인이 난 페이먼트라 증빙을 추가만 할 수 있고, 추가한 파일에는 「승인 뒤 추가」로 표시됩니다.</small>}
      {canAdd && full && err !== FULL && <small className="muted">{FULL}</small>}
      {over && <div className="pf-drophint" aria-hidden="true">{full ? FULL : "여기에 놓으면 증빙으로 첨부합니다"}</div>}
      {err && <p className="error" role="alert">{err}</p>}
      {approving && touched && !wait && (
        <p className="pay-gap" role="status">{STALE} <button type="button" className="btn small" onClick={() => window.location.reload()}>새로 불러오기</button></p>
      )}
      {(list.length > 0 || jobs.length > 0) && (
        <ul className="pf-list">
          {list.map((f) => (
            <li key={f.id}>
              <button type="button" className="pf-thumb" onClick={() => setView(f.id)} aria-label={`${f.kind} ${f.name} 크게 보기`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {f.gone || f.mime === "application/pdf" ? <span>{f.gone ? "기간 지남" : "PDF"}</span> : <img src={`/files/${f.id}`} alt="" loading="lazy" />}
              </button>
              <div className="pf-info">
                <button type="button" className="fv-open" onClick={() => setView(f.id)} title={f.name}>{f.name}</button>
                <small className="muted">{showBytes(f.bytes)} · {f.by} {f.at.replace(/-/g, ".")}{f.late ? <>{" "}<span className="chip warn">· 승인 뒤 추가</span></> : null}</small>
                <span className="pf-tools">
                  {canEdit && !f.gone ? (
                    <select form="" value={(saving?.id === f.id && saving.kind) || f.kind} aria-disabled={!!saving || undefined} aria-label={`${f.name} 증빙 종류`} onChange={(e) => edit(f, e.target.value)}>
                      {FILE_KINDS.map((k) => <option key={k}>{k}</option>)}
                    </select>
                  ) : <span>{f.kind}</span>}
                  {canEdit && (
                    <button type="button" className="btn mini" data-off={f.id} aria-disabled={!!saving || undefined} aria-label={`${f.name} 제외`} onClick={(e) => edit(f, undefined, e.currentTarget)}>제외</button>
                  )}
                </span>
              </div>
            </li>
          ))}
          {jobs.map((j) => (
            <li key={`j${j.key}`} data-job={j.key} className={j.error ? "bad" : "up"}>
              <span className="pf-thumb"><span>{j.error ? "실패" : j.key === now ? "올리는 중" : "대기 중"}</span></span>
              <div className="pf-info">
                <span>{j.name}</span>
                {j.error && <small className="error" role="alert">{j.error}</small>}
                <span className="pf-tools">
                  {j.error ? (
                    <>
                      {j.again && <button type="button" className="btn mini" aria-disabled={j.checking || undefined} aria-label={`${j.name} 다시 올리기`} onClick={(e) => jobClick(e, j, () => retry(j))}>다시 올리기</button>}
                      <button type="button" className="btn mini" aria-disabled={j.checking || undefined} aria-label={`${j.name} 지우기`} onClick={(e) => jobClick(e, j, () => forget(j))}>{j.checking ? "확인 중" : "지우기"}</button>
                    </>
                  ) : (
                    <button type="button" className="btn mini" aria-label={`${j.name} 올리기 취소`} onClick={(e) => jobClick(e, j, () => cancel(j))}>취소</button>
                  )}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
      <span className="sr" role="status">{say}</span>
      {view !== undefined && <FileViewer pay={pay} files={list} start={view} onClose={() => setView(undefined)} />}
    </section>
  );
}
