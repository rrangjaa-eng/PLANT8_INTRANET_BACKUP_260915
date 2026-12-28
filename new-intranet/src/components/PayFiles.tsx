"use client";
/**
 * 페이먼트의 증빙 칸. 올리기·제외·종류 바꾸기는 그 자리에서 바로 저장된다(페이먼트 「저장」과 따로).
 *   - 파일 칸·종류 칸은 form="" 로 페이먼트 양식에서 떼어 둔다: 저장 때 파일이 함께 실려 가지 않고(저장 요청은 1MB 까지),
 *     「저장하지 않은 내용」 경고에도 걸리지 않는다.
 *   - 고칠 수 있는 화면에서는 화면을 새로 부르지 않는다(router.refresh 금지). 저장 충돌을 가리는 숨은 값(_ver)만 새로워져 남이 고친 것을 덮게 된다.
 *     승인이 난 뒤 추가할 때만 새로 부른다(결재 단추가 지금 증빙을 본 것으로 맞춰지게).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { callFiles, shrinkImage } from "@/lib/fileClient";
import { FILE_ACCEPT, FILE_KEEP_YEARS, FILE_KINDS, MAX_FILE_BYTES, MAX_FILE_MB, maxFiles, showBytes, TOO_BIG, tooMany, type FileView, type FilesReply } from "@/lib/fileKinds";
import { filesHold } from "@/lib/filesHold";
import { FileViewer } from "./FileViewer";

const STALE = "증빙이 바뀌었습니다. 승인하려면 화면을 새로 불러와 내용을 확인해 주세요.";
type Job = { key: number; file: File; name: string; error?: string };
const pasted = (i: number) => {
  const d = new Date(), z = (n: number) => String(n).padStart(2, "0");
  return `붙여넣은 그림 ${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}${i ? `-${i + 1}` : ""}.png`;
};

export function PayFiles({ target, pay, files, canAdd, canEdit, approving }: { /** 올릴 곳: "pay=12" 또는 "pro=3&line=4&line=5" */ target: string; pay?: number; files: FileView[]; canAdd: boolean; /** 제외·종류 바꾸기 */ canEdit: boolean; /** 이 화면에 승인 단추가 있는가 */ approving?: boolean }) {
  const router = useRouter();
  const [list, setList] = useState(files);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [err, setErr] = useState("");
  const [say, setSay] = useState("");
  const [view, setView] = useState<number>();
  const [over, setOver] = useState(false);
  const [saving, setSaving] = useState(false);
  /** 화면을 연 뒤 여기서 증빙을 바꿨는가. 승인 단추의 결재 지문은 화면을 새로 불러와야 맞는다 */
  const [touched, setTouched] = useState(false);
  const max = maxFiles(!!pay);
  const running = useRef(false);
  // 올리기·제외·종류 바꾸기는 하나씩 차례로 한다: 답(목록 전체)이 뒤바뀐 차례로 와서 옛 목록이 새 목록을 덮지 않게
  const turn = useRef<Promise<unknown>>(Promise.resolve());
  const inTurn = useCallback((fn: () => Promise<FilesReply>) => {
    const p = turn.current.then(fn);
    turn.current = p.catch(() => {});
    return p;
  }, []);
  const seq = useRef(0);
  const hold = useRef<HTMLInputElement>(null);
  const picks = useRef<HTMLInputElement>(null);
  const shot = useRef<HTMLInputElement>(null);

  // 서버가 화면을 다시 그리면 그 목록을 따른다
  const from = JSON.stringify(files);
  useEffect(() => {
    setList(JSON.parse(from) as FileView[]);
    setTouched(false);
  }, [from]);

  const busy = jobs.some((j) => !j.error);
  const wait = busy || saving;
  const failed = jobs.some((j) => j.error);

  // 올리거나 제외·종류를 바꾸는 중이거나 못 올린 파일이 있으면 페이먼트를 저장하지 않는다(증빙이 빠진 채 올라가지 않게). 브라우저가 이 말을 단추 곁에 띄운다
  useEffect(() => {
    const why = busy ? "증빙을 올리는 중입니다. 다 올라간 뒤 다시 눌러 주세요." : saving ? "증빙을 바꾸는 중입니다. 잠시 뒤 다시 눌러 주세요." : failed ? "올리지 못한 증빙이 있습니다. 다시 올리거나 지운 뒤 눌러 주세요." : "";
    hold.current?.setCustomValidity(why);
    filesHold.set(why || (touched ? STALE : ""));
  }, [busy, saving, failed, touched]);
  useEffect(() => () => filesHold.set(""), []);
  useEffect(() => {
    if (!wait) return;
    const stay = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", stay);
    return () => window.removeEventListener("beforeunload", stay);
  }, [wait]);

  // 하나씩 차례로 올린다
  useEffect(() => {
    const job = jobs.find((j) => !j.error);
    if (!job || running.current) return;
    running.current = true;
    inTurn(async () => {
      const blob = await shrinkImage(job.file);
      if (blob.size > MAX_FILE_BYTES) return { ok: false, msg: TOO_BIG };
      return callFiles(`/files?${target}&name=${encodeURIComponent(job.name)}`, { method: "POST", body: blob, headers: { "Content-Type": "application/octet-stream" } });
    }).catch(() => ({ ok: false, msg: "사진을 읽지 못했습니다. 다시 골라 주세요." }) as FilesReply).then((r) => {
      running.current = false;
      if (r.ok && r.files) {
        setList(r.files);
        setSay(`${job.name} 첨부했습니다.`);
        setJobs((x) => x.filter((j) => j.key !== job.key));
        if (canEdit) setTouched(true);
        else router.refresh();
      } else setJobs((x) => x.map((j) => (j.key === job.key ? { ...j, error: r.msg || "첨부하지 못했습니다." } : j)));
    });
  }, [jobs, target, canEdit, router, inTurn]);

  const add = (all: File[], paste = false) => {
    setErr("");
    const room = max - list.length - jobs.length;
    if (all.length > room) setErr(`${tooMany(!!pay)} ${all.length}개 가운데 ${Math.max(0, room)}개만 올립니다.`);
    setJobs((x) => [...x, ...all.slice(0, Math.max(0, room)).map((file, i) => ({ key: ++seq.current, file, name: paste && /^image\.\w+$/.test(file.name) ? pasted(i) : file.name }))]);
  };
  const addRef = useRef(add);
  addRef.current = add;

  // 화면 어디에 놓아도 첨부된다. 막지 않으면 브라우저가 그 파일을 열어 적던 내용이 사라진다. 붙여넣기는 글자 칸에 글자를 붙이는 중이면 건드리지 않는다
  useEffect(() => {
    const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
    const drag = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = canAdd ? "copy" : "none";
      setOver(canAdd);
    };
    const leave = (e: DragEvent) => {
      if (!e.relatedTarget) setOver(false);
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setOver(false);
      if (canAdd) addRef.current([...(e.dataTransfer?.files ?? [])]);
    };
    const paste = (e: ClipboardEvent) => {
      const got = [...(e.clipboardData?.files ?? [])];
      if (!canAdd || !got.length) return;
      const typing = (e.target as Element | null)?.closest?.("input, textarea, [contenteditable]");
      if (typing && e.clipboardData?.types.includes("text/plain")) return; // 엑셀은 글자와 그림을 함께 복사한다
      e.preventDefault();
      addRef.current(got, true);
    };
    window.addEventListener("dragover", drag);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    document.addEventListener("paste", paste);
    return () => {
      window.removeEventListener("dragover", drag);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
      document.removeEventListener("paste", paste);
    };
  }, [canAdd]);

  const edit = async (id: number, method: "PATCH" | "DELETE", q: string, done: string) => {
    setErr("");
    setSaving(true);
    const r = await inTurn(() => callFiles(`/files/${id}${q}`, { method }));
    setSaving(false);
    if (r.ok && r.files) (setList(r.files), setSay(done), setTouched(true));
    else setErr(r.msg || "저장하지 못했습니다. 다시 눌러 주세요.");
  };
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    add([...(e.target.files ?? [])]);
    e.target.value = ""; // 같은 파일을 다시 골라도 올라가게
  };

  if (!canAdd && !list.length) return null;
  return (
    <section className={over ? "wide pf noprint over" : "wide pf noprint"} aria-label="증빙">
      <div className="pf-head">
        <b>증빙{list.length ? ` ${list.length}개` : ""}</b>
        {canAdd && (
          <>
            <button type="button" className="btn small" onClick={() => picks.current?.click()}>파일 첨부</button>
            <button type="button" className="btn small pf-shot" onClick={() => shot.current?.click()}>사진 찍기</button>
            <input ref={picks} form="" type="file" hidden multiple accept={FILE_ACCEPT} onChange={pick} aria-label="증빙 파일" />
            <input ref={shot} form="" type="file" hidden accept="image/*" capture="environment" onChange={pick} aria-label="증빙 사진 찍기" />
            <input ref={hold} type="checkbox" className="pf-hold" tabIndex={-1} aria-label="증빙 올리기 확인" checked={false} onChange={() => {}} />
          </>
        )}
        {canAdd && <small className="muted pf-tip"><span className="pf-drop">파일을 화면에 끌어다 놓거나 캡처를 붙여넣기(Ctrl+V) 해도 됩니다. </span>PDF·사진, 한 개 {MAX_FILE_MB}MB·{max}개까지, {FILE_KEEP_YEARS}년 보관</small>}
      </div>
      {canAdd && !canEdit && <small className="muted">승인이 난 페이먼트라 증빙을 추가만 할 수 있고, 추가한 파일에는 「승인 뒤 추가」로 표시됩니다.</small>}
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
                <small className="muted">{showBytes(f.bytes)} · {f.by} {f.at.replace(/-/g, ".")}{f.late ? <span className="chip warn"> · 승인 뒤 추가</span> : null}</small>
                <span className="pf-tools">
                  {canEdit ? (
                    <select form="" value={f.kind} disabled={saving} aria-label={`${f.name} 증빙 종류`} onChange={(e) => edit(f.id, "PATCH", `?kind=${encodeURIComponent(e.target.value)}`, "증빙 종류를 바꿨습니다.")}>
                      {FILE_KINDS.map((k) => <option key={k}>{k}</option>)}
                    </select>
                  ) : <span>{f.kind}</span>}
                  {canEdit && (
                    <button type="button" className="btn mini" disabled={saving} aria-label={`${f.name} 제외`}
                      onClick={() => window.confirm(`「${f.name}」을(를) 증빙에서 제외하시겠습니까?`) && edit(f.id, "DELETE", "", "증빙에서 제외했습니다.")}>제외</button>
                  )}
                </span>
              </div>
            </li>
          ))}
          {jobs.map((j) => (
            <li key={`j${j.key}`} className={j.error ? "bad" : "up"}>
              <span className="pf-thumb"><span>{j.error ? "실패" : "올리는 중"}</span></span>
              <div className="pf-info">
                <span>{j.name}</span>
                {j.error && <small className="error" role="alert">{j.error}</small>}
                {j.error && (
                  <span className="pf-tools">
                    <button type="button" className="btn mini" onClick={() => setJobs((x) => x.map((y) => (y.key === j.key ? { ...y, error: undefined } : y)))}>다시 올리기</button>
                    <button type="button" className="btn mini" onClick={() => setJobs((x) => x.filter((y) => y.key !== j.key))}>지우기</button>
                  </span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <span className="pf-hold" role="status">{say}</span>
      {view !== undefined && <FileViewer pay={pay} files={list} start={view} onClose={() => setView(undefined)} />}
    </section>
  );
}
