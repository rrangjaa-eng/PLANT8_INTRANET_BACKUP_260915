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
import { cancelUpload, retryToken } from "@/lib/cancels";
import { askAdd, callFiles, CANCELLED, failedJob, fullMsg, roomMsg, sendFile, type CallReply } from "@/lib/fileClient";
import { FILE_ACCEPT, FILE_KEEP_YEARS, FILE_KINDS, filesSeen, LATE_LABEL, MAX_FILE_MB, maxFiles, showBytes, UNLINKED_KEEP_DAYS, type FileView } from "@/lib/fileKinds";
import { filesHold, holdLabel } from "@/lib/filesHold";
import { josa } from "@/lib/josa";
import { sure } from "@/lib/sure";
import { holdLeave } from "@/lib/unsaved";
import { newOnceToken } from "@/lib/onceToken";
import { DROPPED } from "./dirtyForms";
import { FileViewer } from "./FileViewer";

const STALE = "증빙이 바뀌었습니다. 승인하려면 화면을 새로 불러와 내용을 확인해 주세요.";
const LEFT = "이 화면을 떠나 올리기를 중단했습니다. 이미 첨부되었으면 증빙 목록에 표시됩니다.";
/** 취소·지우기로 항목이 빠지면 아래 항목이 그 자리로 올라온다: 두 번 누름의 둘째가 다른 파일을 지우지 않게 이만큼은 다른 항목의 단추를 받지 않는다 */
const SETTLE_MS = 500;
type Job = {
  key: number; file: File; name: string;
  /** 다시 올려도 같은 번호: 답만 못 받은 것이면 서버가 알아보고 두 번 붙이지 않는다 */ token: string;
  /** 파일을 고를 때 화면에 보이던 업체. 차례를 기다리거나 다시 올리는 사이 화면의 업체가 바뀌어도 이것으로 견준다 */ party?: string;
  error?: string; /** 그대로 다시 올려 볼 만한 실패 */ again?: boolean; /** 됐을 수도 있다 */ unknown?: boolean;
  /** 그사이 승인이 나 서버가 되물었다 */ late?: boolean; /** 첨부하면 뺄 수 없음을 안다 */ lateOk?: boolean;
  /** 지우기 전에 목록을 다시 읽는 중 */ checking?: boolean;
};
type Props = { /** 화면이 본 업체의 지문(paymentFiles.partyOf): 그사이 업체가 바뀌었으면 서버가 받지 않는다 */ party?: string; /** 올릴 곳: "pay=12" 또는 "pro=3&line=4&line=5" */ target: string; pay?: number; files: FileView[]; canAdd: boolean; /** 제외·종류 바꾸기 */ canEdit: boolean; /** 이 화면에 승인 단추가 있는가 */ approving?: boolean };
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

function Box({ target, pay, party, files, canAdd, canEdit: could, approving }: Props) {
  /** 지금 제외·종류 바꾸기가 되는가. 화면을 연 뒤 승인이 나거나 반려되면 서버의 답(edit)을 따른다 */
  const [open, setOpen] = useState(could);
  const canEdit = canAdd && open;
  const [list, setList] = useState(files);
  const [jobs, setJobs] = useState<Job[]>([]);
  /** 지금 올리는 파일. 나머지는 차례를 기다린다 */
  const [now, setNow] = useState<number>();
  const [err, setErr] = useState("");
  const [say, setSay] = useState("");
  /** 목록을 다시 읽지 못한 까닭: 보이는 목록이 지금 것이 아닐 수 있다 */
  const [unread, setUnread] = useState("");
  /** 떠나겠다고 답했다: 올리기를 멈췄고, 다시 묻지 않는다 */
  const [quit, setQuit] = useState(false);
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
      if (r.ok && r.files && alive.current) {
        setList(r.files);
        setUnread("");
        if (r.edit !== undefined) setOpen(r.edit);
      }
      return r;
    });
    turn.current = p.catch(() => {});
    return p;
  }, []);
  const read = useCallback(async () => {
    const r = await inTurn(() => callFiles(`/files?${target}`));
    if (!r.ok && alive.current) setUnread(r.msg || "첨부 파일을 불러오지 못했습니다.");
    return r;
  }, [inTurn, target]);
  const seq = useRef(0);
  const box = useRef<HTMLElement>(null);
  const addBtn = useRef<HTMLButtonElement>(null);
  const picks = useRef<HTMLInputElement>(null);
  const shot = useRef<HTMLInputElement>(null);

  // 떠나면 올리던 것을 멈추고 서버에도 취소를 알린다(이미 받은 파일이 떠난 뒤 붙지 않게)
  const sent = useRef<Job[]>([]);
  sent.current = jobs.filter((j) => j.unknown || j.key === now);
  /** 떠나며 멈춘 파일: 끊긴 요청의 답이 와도 적어 둔 까닭(LEFT)을 바꾸지 않는다 */
  const halted = useRef(new Set<number>());
  /** 지금 답을 기다리는 파일(running) */
  const flying = useRef(0);
  /** 브라우저가 떠난 화면을 그대로 두었다가 뒤로 가기로 되살린 횟수 */
  const [back, setBack] = useState(0);
  useEffect(() => {
    alive.current = true;
    const drop = () => {
      ctl.current?.abort();
      for (const j of sent.current) void cancelUpload(j.token, j.name);
      sent.current = [];
    };
    // 브라우저는 떠난 화면을 그대로 두었다가 뒤로 가기로 되살리기도 한다. 떠난 것으로 끝내 두어, 돌아왔을 때 기다리던 파일이 이어 올라가지 않게 한다
    const hide = () => {
      const going = new Set(sent.current.map((j) => j.key));
      drop();
      if (running.current) halted.current.add(flying.current);
      setJobs((x) => x.map((j) => (j.error ? j : { ...j, ...failedJob(j, { ok: false, msg: LEFT, again: true, unknown: going.has(j.key) || undefined }) })));
    };
    // 「떠날까요?」에 떠난다고 했다. 화면이 바뀌기까지 시간이 걸리고 바뀌지 않을 수도 있어 바로 멈춘다
    const quitNow = () => {
      hide();
      setQuit(true);
    };
    const show = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      setBack((n) => n + 1);
      setQuit(false);
    };
    window.addEventListener(DROPPED, quitNow);
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", show);
    return () => {
      window.removeEventListener(DROPPED, quitNow);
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
    setOpen(could);
    if (canAdd) void read();
    else setList(files);
  }, [files, canAdd, could, read]);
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
  // 자리가 생기면 자리가 없다던 말을 거둔다
  useEffect(() => {
    if (!full) setErr((x) => (x === fullMsg(true) || x === fullMsg(false) ? "" : x));
  }, [full]);
  /** 답을 못 받은 파일이 목록에 보이면 이미 첨부된 것이다: 다시 올리거나 지우라고 하지 않는다 */
  useEffect(() => {
    const got = jobs.filter((j) => j.error && !j.checking && list.some((f) => f.token === j.token));
    if (!got.length) return;
    setJobs((x) => x.filter((j) => !got.some((g) => g.key === j.key)));
    setSay(`${got.map((j) => j.name).join(", ")} 첨부되었습니다.`);
  }, [jobs, list]);

  // 올리거나 제외·종류를 바꾸는 중이거나 못 올린 파일이 있으면 페이먼트를 저장하지 않는다(증빙이 빠진 채 올라가지 않게). 브라우저가 이 말을 단추 곁에 띄운다
  const why = busy ? "증빙을 올리는 중입니다. 다 올라간 뒤 다시 눌러 주세요." : saving ? "증빙을 바꾸는 중입니다. 잠시 뒤 다시 눌러 주세요." : failed ? "올리지 못한 증빙이 있습니다. 다시 올리거나 삭제한 뒤 눌러 주세요." : "";
  const lose = quit ? "" : busy ? "증빙을 올리는 중입니다. 이 화면을 떠나면 올리기가 중단됩니다. 그때까지 첨부된 파일은 남습니다." : saving ? "증빙을 바꾸는 중입니다. 이 화면을 떠나면 바뀌지 않을 수 있습니다." : failed ? "올리지 못한 증빙이 있습니다. 이 화면을 떠나면 다시 선택해야 합니다." : "";
  useLayoutEffect(() => filesHold.set(why || (touched ? STALE : ""), !!why), [why, touched]);
  useLayoutEffect(() => filesHold.setMoved(touched), [touched]);
  useEffect(() => () => {
    filesHold.set("");
    filesHold.setMoved(false);
  }, []);
  useLayoutEffect(() => {
    filesHold.setSeen(filesSeen(list));
    return () => filesHold.setSeen();
  }, [list]);
  useEffect(() => (lose ? holdLeave(lose) : undefined), [lose, back]); // 떠나겠다고 답하면 등록이 비워진다(passLeave). 돌아왔으면 다시 등록한다

  /** 방금 취소·지우기를 누른(또는 그래서 빠진) 항목과 그때 */
  const last = useRef({ key: 0, at: 0 });
  const settle = (key: number) => void (last.current = { key, at: Date.now() });
  const slipped = (key?: number) => key !== last.current.key && Date.now() - last.current.at < SETTLE_MS;

  const tooLate = (name: string) => `${name}${josa(name, "은는")} 이미 첨부되어 취소하지 못했습니다. 증빙 목록에서 확인해 주세요.`;
  /**
   * 올리지 못한 파일을 지운다. 됐는지 모르는 것은 서버에서도 취소해 뒤늦게 붙지 않게 한다. 앞 파일이 올라가는 동안에도 기다리지 않고 바로 보낸다.
   * 이미 붙었으면 목록에 보인 뒤에 지운다: 붙은 줄 모르고 저장하지 않게
   */
  const forget = async (j: Job) => {
    if (j.checking) return;
    let done = false; // 이미 첨부되었다
    if (j.unknown) {
      const mark = (m: Partial<Job>) => setJobs((x) => x.map((y) => (y.key === j.key ? { ...y, ...m } : y)));
      mark({ checking: true });
      const r = await cancelUpload(j.token, j.name);
      const at = r.attached && alive.current ? await read() : r;
      if (!alive.current) return;
      // 거절이든 끊김이든 「취소됐다」는 답을 받은 때만 지운다
      if (!at.ok) return mark({ checking: false, error: `취소되었는지 확인하지 못해 삭제하지 않았습니다. ${at.msg ?? ""}`.trim() });
      done = !!r.attached;
    }
    settle(j.key);
    if (done) setErr(tooLate(j.name));
    else setSay(`${j.name}${josa(j.name, "을를")} 올리지 않고 목록에서 삭제했습니다.`);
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
    flying.current = job.key;
    const c = (ctl.current = new AbortController());
    setNow(job.key);
    // 앞 파일의 「첨부했습니다」가 읽히기 전에 지워지지 않게 이어 말한다
    setSay(`${before} ${job.name} 올리는 중입니다.`.trim());
    // 앞의 일(목록 읽기 등)이 끝나기를 기다리는 동안 취소하면 기다리지 않고 바로 놓는다. 아직 보내지 않았으니 안 된 것이 확실하다
    const cut: CallReply = { ok: false, msg: CANCELLED, again: true };
    let begun = false;
    const waiting = new Promise<CallReply>((ok) => c.signal.addEventListener("abort", () => !begun && ok(cut)));
    const sending = inTurn(async () => {
      if (c.signal.aborted) return cut;
      begun = true;
      return sendFile(target, job, c.signal);
    }).catch((): CallReply => ({ ok: false, unknown: true, again: true }));
    void Promise.race([sending, waiting]).then((r) => {
      running.current = false;
      ctl.current = null;
      if (!alive.current) return;
      setNow(undefined);
      if (halted.current.delete(job.key) && !(r.ok && r.files)) {
        setJobs((x) => [...x]); // 답이 오기 전에 「다시 올리기」를 눌렀으면 이제 차례를 준다
        return void read();
      }
      const drop = dropped.current.delete(job.key);
      if (r.ok && r.files) {
        if (drop) setErr(tooLate(job.name));
        // 같은 파일이 이미 있으면 서버가 그렇다고 알린다. 된 것이라 다시 올리라고 하지 않는다
        if (r.msg) setErr(r.msg);
        done.current = r.msg || `${job.name}${josa(job.name, "을를")} 첨부했습니다.`;
        setSay(done.current);
        settle(job.key);
        setJobs((x) => x.filter((j) => j.key !== job.key));
      } else if (drop) void stopRef.current({ ...job, unknown: job.unknown || r.unknown });
      else {
        setJobs((x) => x.map((j) => (j.key === job.key ? { ...j, ...failedJob(j, r) } : j)));
        setSay(`${job.name}${josa(job.name, "을를")} 첨부하지 못했습니다.`);
        if (r.late) setOpen(false);
        void read(); // 답만 못 받고 올라갔을 수 있다. 개수 한도에 걸렸으면 다른 창에서 올린 것이 보인다
      }
    });
  }, [jobs, target, inTurn, read]);

  /** 자리가 없다고 알리고 목록을 다시 읽는다: 다른 창에서 제외했으면 자리가 난다 */
  const noRoom = () => {
    setErr(FULL);
    void read();
  };
  const retry = async (j: Job) => {
    if (j.checking || sending()) return;
    // 이미 올라간 파일일 수 있으면 자리가 없어도 보낸다(서버가 같은 번호를 알아본다)
    if (full && !j.unknown) return noRoom();
    if (j.late && !(await sure({ title: "증빙 추가", text: askAdd([j.name]) }))) return;
    setErr("");
    setQuit(false);
    setJobs((x) => x.map((y) => (y.key === j.key ? { ...y, token: retryToken(j.token), error: undefined, again: undefined, late: undefined, lateOk: y.lateOk || j.late } : y)));
  };
  /** 올리기 취소. 지금 올리는 것은 연결부터 끊고 끝난 뒤 지운다(서버에도 바로 알린다). 차례를 기다리던 것은 바로 지운다 */
  const cancel = (j: Job) => {
    if (j.key !== now) return void stop(j);
    dropped.current.add(j.key);
    ctl.current?.abort();
  };

  /** how: 고르기는 바로, 끌어다 놓기·붙여넣기는 제외할 수 없는 화면이면 물어보고 넣는다 */
  const add = async (all: File[], how: "pick" | "drop" | "paste") => {
    if (!all.length || sending()) return;
    setErr(roomMsg(!!pay, canEdit, room, all.length));
    const put = all.slice(0, Math.max(0, room)).map((file, i) => ({ file, name: how === "paste" && /^image\.\w+$/.test(file.name) ? pasted(i) : file.name }));
    if (!put.length) return void read(); // 다른 창에서 제외했으면 자리가 난다
    if (how !== "pick" && !canEdit && !(await sure({ title: "증빙 추가", text: askAdd(put.map((f) => f.name)) }))) return setErr(""); // 올리지 않으니 몇 개만 올린다는 말도 거둔다
    setQuit(false);
    setJobs((x) => [...x, ...put.map((f) => ({ ...f, key: ++seq.current, token: newOnceToken(), party, lateOk: !canEdit }))]);
  };
  const addRef = useRef(add);
  addRef.current = add;

  // 화면 어디에 놓아도 첨부된다. 막지 않으면 브라우저가 그 파일을 열어 적던 내용이 사라진다. 붙여넣기는 글자 칸에 글자를 붙이는 중이면 건드리지 않는다
  useEffect(() => {
    // 화면 안의 사진·링크를 끌면 브라우저가 그것도 파일이라고 한다: 이미 있는 증빙이 한 번 더 붙지 않게 가른다
    let inner = false;
    const start = () => void (inner = true);
    const end = () => void (inner = false);
    // 앞에 창(바로 보기 등)이 떠 있으면 뒤 화면에 놓이거나 붙지 않는다. 파일을 여는 것만 막는다
    const covered = () => !!document.querySelector("dialog[open]");
    const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
    const drag = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      const ok = canAdd && !inner && !covered();
      if (e.dataTransfer) e.dataTransfer.dropEffect = ok ? "copy" : "none";
      setOver(ok);
    };
    const leave = (e: DragEvent) => {
      if (!e.relatedTarget) setOver(false);
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setOver(false);
      if (canAdd && !inner && !covered()) addRef.current([...(e.dataTransfer?.files ?? [])], "drop");
    };
    const paste = (e: ClipboardEvent) => {
      const got = [...(e.clipboardData?.files ?? [])];
      if (!canAdd || !got.length || covered()) return;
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
    if (slipped(j.key)) return;
    if (!e.currentTarget.hasAttribute("data-retry")) settle(j.key);
    left.current = { from: e.currentTarget, next: `[data-job="${j.key}"] button` };
    fn();
  };

  /** kind 가 있으면 종류 바꾸기, 없으면 제외 */
  const edit = async (f: FileView, kind?: string, from?: Element) => {
    if (saving || kind === f.kind || (!kind && slipped()) || sending()) return;
    if (!kind && !(await sure({ title: "증빙 제외", text: `「${f.name}」${josa(f.name, "을를")} 증빙에서 제외하시겠습니까?`, danger: true }))) return;
    if (!alive.current || saving || sending()) return; // 답하는 사이 화면을 떠났거나 다른 것을 보내기 시작했다
    setErr("");
    setSaving({ id: f.id, kind });
    if (from) left.current = { from, next: `[data-off="${list[list.findIndex((x) => x.id === f.id) + 1]?.id}"]` };
    const r = await inTurn(() => callFiles(`/files/${f.id}?${target}&was=${encodeURIComponent(f.kind)}${kind ? `&kind=${encodeURIComponent(kind)}` : ""}`, { method: kind ? "PATCH" : "DELETE" }));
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

  /** 이름이 같은 파일은 몇 번째인지도 읽는다(화면 읽기가 단추를 가릴 수 있게) */
  const names = [...list.map((f) => f.name), ...jobs.map((j) => j.name)];
  const called = (i: number) => (names.indexOf(names[i]) === names.lastIndexOf(names[i]) ? names[i] : `${names[i]} (${names.slice(0, i + 1).filter((n) => n === names[i]).length}번째)`);

  if (!canAdd && !list.length && !unread) return null;
  return (
    <section id="pay-files" ref={box} className={over ? "wide pf anchor noprint over" : "wide pf anchor noprint"} aria-label="증빙">
      <div className="pf-head">
        <b>증빙{list.length ? ` ${list.length}개` : ""}</b>
        {canAdd && (
          <>
            <button ref={addBtn} type="button" className="btn small" aria-disabled={full || undefined} onClick={() => (full ? noRoom() : picks.current?.click())}>파일 첨부</button>
            <button type="button" className="btn small pf-shot" aria-disabled={full || undefined} onClick={() => (full ? noRoom() : shot.current?.click())}>사진 촬영</button>
            <input ref={picks} form="" type="file" hidden multiple accept={FILE_ACCEPT} onChange={pick} aria-label="증빙 파일" />
            <input ref={shot} form="" type="file" hidden accept="image/*" capture="environment" onChange={pick} aria-label="증빙 사진 촬영" />
            {/* 화면에 보이는 증빙의 지문: 저장할 때 서버가 지금 붙은 것과 견준다 */}
            <input type="hidden" name="_files" value={filesSeen(list)} />
            {why && <input ref={(el) => el?.setCustomValidity(why)} type="checkbox" className="sr pf-hold" tabIndex={-1} aria-label={holdLabel(why)} checked={false} onChange={() => {}} />}
          </>
        )}
        {canAdd && <small className="muted pf-tip"><span className="pf-drop">끌어다 놓기·붙여넣기(Ctrl+V) · </span>PDF·사진, 한 개 {MAX_FILE_MB}MB·{max}개까지, {pay ? `${FILE_KEEP_YEARS}년 보관` : `${UNLINKED_KEEP_DAYS}일 안에 저장하지 않으면 삭제`}</small>}
      </div>
      {canAdd && !canEdit && <small className="muted">승인이 난 페이먼트라 추가만 할 수 있습니다.</small>}
      {canAdd && full && err !== FULL && <small className="muted">{FULL}</small>}
      {over && <div className="pf-drophint" aria-hidden="true">{full ? FULL : "여기에 놓으면 증빙으로 첨부합니다"}</div>}
      {err && <p className="error" role="alert">{err}</p>}
      {unread && <p className="error" role="alert">증빙 목록을 다시 읽지 못했습니다. 보이는 목록이 지금과 다를 수 있습니다. {unread} <button type="button" className="btn small" onClick={() => void read()}>다시 읽기</button></p>}
      {approving && touched && !wait && (
        <p className="pay-gap" role="status">{STALE} <button type="button" className="btn small" onClick={() => window.location.reload()}>새로 불러오기</button></p>
      )}
      {(list.length > 0 || jobs.length > 0) && (
        <ul className="pf-list">
          {list.map((f, i) => (
            <li key={f.id}>
              <button type="button" className="pf-thumb" onClick={() => setView(f.id)} aria-label={`${f.kind} ${called(i)} 크게 보기`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {f.gone || f.mime === "application/pdf" ? <span>{f.gone ? "기간 지남" : "PDF"}</span> : <img src={`/files/${f.id}`} alt="" loading="lazy" />}
              </button>
              <div className="pf-info">
                <button type="button" className="fv-open" onClick={() => setView(f.id)} title={f.name}>{f.name}</button>
                <small className="muted">{showBytes(f.bytes)} · {f.by} {f.at.replace(/-/g, ".")}{f.late ? <>{" "}<span className="chip warn">· {LATE_LABEL}</span></> : null}</small>
                <span className="pf-tools">
                  {canEdit && !f.gone ? (
                    <select form="" value={(saving?.id === f.id && saving.kind) || f.kind} aria-disabled={!!saving || undefined} aria-label={`${called(i)} 증빙 종류`} onChange={(e) => edit(f, e.target.value)}>
                      {FILE_KINDS.map((k) => <option key={k}>{k}</option>)}
                    </select>
                  ) : <span>{f.kind}</span>}
                  {canEdit && (
                    <button type="button" className="btn mini" data-off={f.id} aria-disabled={!!saving || undefined} aria-label={`${called(i)} 제외`} onClick={(e) => edit(f, undefined, e.currentTarget)}>제외</button>
                  )}
                </span>
              </div>
            </li>
          ))}
          {jobs.map((j, i) => (
            <li key={`j${j.key}`} data-job={j.key} className={j.error ? "bad" : "up"}>
              <span className="pf-thumb"><span data-wait={!j.error && j.key === now ? "" : undefined}>{j.error ? "실패" : j.key === now ? "올리는 중" : "대기 중"}</span></span>
              <div className="pf-info">
                <span>{j.name}</span>
                {j.error && <small className="error" role="alert">{j.error}</small>}
                <span className="pf-tools">
                  {j.error ? (
                    <>
                      {j.again && <button type="button" className="btn mini" aria-disabled={j.checking || undefined} data-retry="1" aria-label={`${called(list.length + i)} 다시 올리기`} onClick={(e) => jobClick(e, j, () => retry(j))}>다시 올리기</button>}
                      <button type="button" className="btn mini" aria-disabled={j.checking || undefined} data-wait={j.checking ? "확인 중" : undefined} aria-label={`${called(list.length + i)} 삭제`} onClick={(e) => jobClick(e, j, () => forget(j))}>삭제</button>
                    </>
                  ) : (
                    <button type="button" className="btn mini" aria-label={`${called(list.length + i)} 올리기 취소`} onClick={(e) => jobClick(e, j, () => cancel(j))}>취소</button>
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
