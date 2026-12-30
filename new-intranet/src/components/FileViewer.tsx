"use client";
/**
 * 증빙 바로 보기 창. 페이먼트 화면의 증빙 칸과 목록·결재 대기의 「첨부 n」이 함께 쓴다.
 * 증빙 옆에 지급 내용(공급가·세액·지급 금액·입금 계좌)을 나란히 두어 결재자가 창을 오가지 않고 견준다.
 */
import { UNSURE_ACCOUNT } from "@/lib/bankAccount";
import { closeDialog, openDialog } from "@/lib/browser";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { callFiles } from "@/lib/fileClient";
import { LATE_LABEL, showBytes, type FileView, type PayFacts } from "@/lib/fileKinds";
import { viewed } from "@/lib/viewed";
import { checkUrl, Download } from "./Download";

const LOADING = "불러오는 중입니다.";
const isPdf = (f: FileView) => f.mime === "application/pdf";

/** 지금 보일 자리. 고른 파일이 목록에 없으면(그사이 제외됨) -1, 고른 것이 없으면 첫 파일 */
export const fileAt = (list: Pick<FileView, "id">[], id?: number) => (id === undefined ? (list.length ? 0 : -1) : list.findIndex((f) => f.id === id));
/** 이전(-1)·다음(+1) 자리. 끝에서는 처음으로 돈다 */
export const stepAt = (at: number, by: 1 | -1, n: number) => (at < 0 ? (by > 0 ? 0 : n - 1) : (at + by + n) % n);

export function FileViewer({ pay, files, start, ver, onClose }: { /** 저장된 페이먼트면 번호: 열 때 최신 파일·지급 내용을 읽는다 */ pay?: number; /** 화면이 새로 그려진 결재 지문. 바뀌면 열린 창도 다시 읽는다 */ ver?: string; files?: FileView[]; start?: number; onClose: () => void }) {
  const dlg = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const title = useId();
  const [list, setList] = useState(files ?? []);
  const [facts, setFacts] = useState<PayFacts>();
  const [wait, setWait] = useState(!!pay);
  const [fail, setFail] = useState("");
  const [asked, setAsked] = useState(0);
  const [id, setId] = useState(start);
  const [real, setReal] = useState(false);
  /** 화면에 맞추느라 줄어든 사진인가. 이미 원래 크기면 「원래 크기로 보기」를 두지 않는다 */
  const [shrunk, setShrunk] = useState(false);
  /** 다시 불러온 횟수. 주소에 붙여, 브라우저가 실패한 답을 다시 쓰지 않게 한다 */
  const [tries, setTries] = useState(0);
  const [loaded, setLoaded] = useState("");
  const [broken, setBroken] = useState<{ key: string; msg: string }>();

  useEffect(() => {
    openDialog(dlg.current);
  }, []);
  // 창을 연 채로 올리기가 끝나면 증빙 칸의 목록(files)이 바뀐다: 그것을 바로 보이고, 저장된 페이먼트는 서버에도 다시 묻는다(앞서 물은 답은 버린다)
  useEffect(() => {
    if (files) setList(files);
    if (!pay) return;
    let on = true;
    setWait(true);
    setFail("");
    callFiles(`/files?pay=${pay}`).then((r) => {
      if (!on) return;
      setWait(false);
      setFail(r.ok ? "" : r.msg || "불러오지 못했습니다.");
      if (r.files) setList(r.files);
      // 다시 묻지 못했으면 앞서 받은 금액·계좌를 지금 것처럼 두지 않는다: 실패와 「다시 불러오기」를 보인다
      setFacts(r.ok ? r.facts : undefined);
      if (r.ok && r.ver) viewed.note(pay, r.ver);
    });
    return () => {
      on = false;
    };
  }, [pay, asked, files, ver]);

  // 떠난 화면을 브라우저가 뒤로 가기로 되살리면 창도 떠날 때 모습 그대로다: 지금 증빙·금액·계좌를 다시 묻는다
  useEffect(() => {
    const show = (e: PageTransitionEvent) => e.persisted && setAsked((n) => n + 1);
    window.addEventListener("pageshow", show);
    return () => window.removeEventListener("pageshow", show);
  }, []);

  const at = fileAt(list, id);
  const f = at < 0 ? undefined : list[at];
  const key = f ? `${f.id}:${tries}` : "";
  const src = f ? `/files/${f.id}${tries ? `?r=${tries}` : ""}` : "";
  const bad = broken?.key === key ? broken.msg : "";
  const pdf = f && !f.gone && isPdf(f) ? f.id : undefined;

  /** 파일 바꾸기는 여기 한 곳: 크기·실패 표시·스크롤 자리를 함께 처음으로 돌린다 */
  const show = (next?: number) => {
    if (next === undefined) return;
    body.current?.scrollTo(0, 0);
    stage.current?.scrollTo(0, 0);
    setReal(false);
    // 보고 있는 사진을 다시 고른 것이면 새로 받지 않는다: 줄어든 사진인지(shrunk)는 받은 때에만 잰다
    if (next === f?.id && !broken) return setId(next);
    if (broken) setTries((n) => n + 1);
    setId(next);
    setShrunk(false);
    setBroken(undefined);
  };
  const go = (by: 1 | -1) => show(list[stepAt(at, by, list.length)]?.id);

  /** 열지 못한 까닭(로그인 만료·그사이 제외 등)은 서버에 물어서 알린다 */
  const why = useCallback(async (fid: number, k: string, fallback: string) => {
    if (fallback) setBroken({ key: k, msg: fallback });
    const r = await callFiles(checkUrl(`/files/${fid}?dl=1`));
    if (!r.ok) setBroken((b) => (b && b.key !== k ? b : { key: k, msg: r.msg || "파일을 불러오지 못했습니다." }));
  }, []);
  // PDF 틀은 실패를 알려 주지 않는다(로그인 화면이 틀 안에 뜬다) → 따로 물어본다
  useEffect(() => {
    if (pdf !== undefined) why(pdf, key, "");
  }, [pdf, key, why]);

  const measure = useCallback(() => {
    const i = img.current;
    if (i && !i.closest(".real")) setShrunk(i.naturalWidth > i.clientWidth + 1 || i.naturalHeight > i.clientHeight + 1);
  }, []);
  useEffect(() => {
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [measure, real]);
  // 누른 단추가 화면에서 사라지면 창 안에 초점을 남긴다(잃으면 방향키가 듣지 않는다)
  useEffect(() => {
    if (document.activeElement === document.body) stage.current?.focus();
  }, [key, bad]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || (e.target as Element).closest("select, input")) return;
    if (real) {
      const by = { ArrowLeft: [-80, 0], ArrowRight: [80, 0], ArrowUp: [0, -80], ArrowDown: [0, 80] }[e.key];
      if (!by || (e.target as Element).closest(".fv-side")) return;
      e.preventDefault();
      stage.current?.scrollBy(by[0], by[1]);
    } else if (list.length > 1 && e.key === "ArrowRight") go(1);
    else if (list.length > 1 && e.key === "ArrowLeft") go(-1);
  };

  const again = <button type="button" className="btn" onClick={() => setAsked((n) => n + 1)}>다시 불러오기</button>;
  if (typeof document === "undefined") return null;
  // 창은 늘 화면 맨 바깥에 그린다: 표 칸이나 양식 안에 두면 그곳 모양(글자 크기·링크 화살표)이 창까지 번진다
  return createPortal(
    <dialog ref={dlg} className="fv noprint" aria-labelledby={title} onClose={onClose} onKeyDown={onKey}>
      <div className="fv-head">
        <div className="fv-title">
          <b id={title} aria-live="polite">{f ? `${f.kind} · ${f.name}` : "증빙"}</b>
          {f && <span className="muted">{at + 1}/{list.length} · {showBytes(f.bytes)}{f.late && <> · <span className="chip warn">{LATE_LABEL}</span></>}</span>}
        </div>
        <div className="fv-acts">
          {(list.length > 1 || (!f && list.length > 0)) && <><button type="button" className="btn" onClick={() => go(-1)}>이전</button><button type="button" className="btn" onClick={() => go(1)}>다음</button></>}
          {pdf !== undefined && <a className="btn fv-new" href={`/files/${pdf}`} target="_blank" rel="noopener">PDF 열기</a>}
          {f && !f.gone && <Download key={f.id} className="btn" href={`/files/${f.id}?dl=1`}>내려받기</Download>}
        </div>
        <button type="button" className="btn fv-close" onClick={() => closeDialog(dlg.current)}>닫기</button>
      </div>
      <div ref={body} className="fv-body">
        <div ref={stage} tabIndex={-1} className={real ? "fv-stage real" : "fv-stage"}>
          {!f ? (
            wait ? <p role="status" data-wait="">{LOADING}</p>
              : fail ? <div className="fv-fail"><p role="alert">{fail}</p>{again}</div>
              : <p role="status">{id === undefined ? "첨부한 증빙이 없습니다." : "그사이 제외된 파일입니다."}</p>
          ) : f.gone ? <p>보관 기간이 지나 열 수 없는 파일입니다.</p>
            : bad ? <div className="fv-fail"><p role="alert">{bad}</p><button type="button" className="btn" onClick={() => show(f.id)}>다시 불러오기</button></div>
            : isPdf(f) ? (
              <>
                {/* 손가락으로 쓰는 기기의 브라우저는 화면 안에서 PDF 를 다 보여 주지 못한다(첫 장만·빈 칸) → 틀을 숨기고 새 창으로 연다. lazy: 숨긴 틀은 받지도 않는다 */}
                <iframe key={key} className="fv-pdf" loading="lazy" src={`${src}#navpanes=0`} title={f.name} />
                <p className="fv-pdf-open"><a className="btn primary" href={`/files/${f.id}`} target="_blank" rel="noopener">PDF 열기</a></p>
              </>
            ) : (
              <>
                {loaded !== key && <p role="status" data-wait="">{LOADING}</p>}
                {/* disabled 로 막으면 초점을 잃어 방향키가 듣지 않는다 */}
                <button type="button" className="fv-img" aria-disabled={!shrunk || undefined} onClick={() => shrunk && setReal(!real)} aria-label={!shrunk ? undefined : `${f.kind} ${f.name} ${real ? "화면에 맞게 보기" : "원래 크기로 보기"}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img key={key} ref={img} src={src} alt={`${f.kind} ${f.name}`} onLoad={() => (setLoaded(key), measure())} onError={() => why(f.id, key, "사진을 불러오지 못했습니다.")} />
                </button>
              </>
            )}
        </div>
        <aside className="fv-side">
          {facts ? (
            <dl>
              <dt>P.NO</dt><dd>{facts.num}</dd>
              <dt>행사명</dt><dd>{facts.project}</dd>
              <dt>업체</dt><dd>{facts.company}</dd>
              <dt>공급가</dt><dd className="amt">{facts.supply}</dd>
              <dt>세액</dt><dd className="amt">{facts.taxAmount} <span className="muted">{facts.tax}</span></dd>
              <dt>지급 금액</dt><dd className="amt big">{facts.pay}</dd>
              <dt>입금 계좌</dt><dd>{[facts.account.bank, facts.account.account, facts.account.holder].filter(Boolean).map((x, i) => <div key={i}>{x}</div>)}{!facts.account.sure && facts.account.account && <span className="error">{UNSURE_ACCOUNT}</span>}</dd>
              <dt>세부사항</dt><dd className="prewrap">{facts.remark}</dd>
            </dl>
          ) : !f ? null : wait ? <p role="status" data-wait="">{LOADING}</p> : fail ? <><p className="error" role="alert">{fail}</p>{again}</> : null}
          {(list.length > 1 || (!f && list.length > 0)) && (
            <ul>
              {list.map((x) => (
                <li key={x.id}><button type="button" title={x.name} aria-current={x.id === f?.id || undefined} onClick={() => show(x.id)}><span className="fv-name">{x.kind} · {x.name}</span>{x.late && <span className="chip warn">{LATE_LABEL}</span>}</button></li>
              ))}
            </ul>
          )}
        </aside>
      </div>
    </dialog>,
    document.body,
  );
}

/** 목록·결재 대기의 「첨부 n」 */
export function FilesButton({ num, n, ver }: { num: number; n: number; ver: string }) {
  const [open, setOpen] = useState(false);
  if (!n) return null;
  return (
    <span className="sub">
      <button type="button" className="fv-open" onClick={() => setOpen(true)} aria-label={`P.NO ${num} 첨부 ${n}개 보기`}>첨부 {n}</button>
      {open && <FileViewer pay={num} ver={ver} onClose={() => setOpen(false)} />}
    </span>
  );
}
