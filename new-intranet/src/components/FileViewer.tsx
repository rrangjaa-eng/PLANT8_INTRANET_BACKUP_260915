"use client";
/**
 * 증빙 바로 보기 창. 페이먼트 화면의 증빙 칸과 목록·결재 대기의 「첨부 n」이 함께 쓴다.
 * 증빙 옆에 지급 내용(공급가·세액·지급 금액·입금 계좌)을 나란히 두어 결재자가 창을 오가지 않고 견준다.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { callFiles } from "@/lib/fileClient";
import { showBytes, type FileView, type PayFacts } from "@/lib/fileKinds";

export function FileViewer({ pay, files, start, onClose }: { /** 저장된 페이먼트면 번호: 열 때 최신 파일·지급 내용을 읽는다 */ pay?: number; files?: FileView[]; start?: number; onClose: () => void }) {
  const dlg = useRef<HTMLDialogElement>(null);
  const [list, setList] = useState(files ?? []);
  const [facts, setFacts] = useState<PayFacts>();
  const [msg, setMsg] = useState(pay ? "불러오는 중입니다." : "");
  const [id, setId] = useState(start);
  const [real, setReal] = useState(false);
  const [broken, setBroken] = useState<number>();

  useEffect(() => {
    dlg.current?.showModal();
  }, []);
  useEffect(() => {
    if (!pay) return;
    let on = true;
    callFiles(`/files?pay=${pay}`).then((r) => {
      if (!on) return;
      setMsg(r.ok ? "" : r.msg ?? "");
      if (r.files) setList(r.files);
      setFacts(r.facts);
    });
    return () => {
      on = false;
    };
  }, [pay]);

  const at = Math.max(0, list.findIndex((f) => f.id === id));
  const f = list[at];
  const go = useCallback((n: number) => {
    const next = list[(n + list.length) % list.length];
    if (next) (setId(next.id), setReal(false));
  }, [list]);

  return (
    <dialog
      ref={dlg} className="fv" aria-label="증빙 보기" onClose={onClose}
      onKeyDown={(e) => {
        if (list.length < 2 || (e.target as Element).closest("select, input")) return;
        if (e.key === "ArrowRight") go(at + 1);
        else if (e.key === "ArrowLeft") go(at - 1);
      }}
    >
      <div className="fv-head">
        <b>{f ? `${f.kind} · ${f.name}` : "증빙"}</b>
        {f && <span className="muted">{at + 1}/{list.length} · {showBytes(f.bytes)}{f.late ? <span className="chip warn"> · 승인 뒤 추가</span> : null}</span>}
        <span className="sp" />
        {list.length > 1 && <><button type="button" className="btn" onClick={() => go(at - 1)}>이전</button><button type="button" className="btn" onClick={() => go(at + 1)}>다음</button></>}
        {f && !f.gone && <a className="btn" href={`/files/${f.id}?dl=1`}>내려받기</a>}
        <button type="button" className="btn" onClick={() => dlg.current?.close()}>닫기</button>
      </div>
      <div className="fv-body">
        <div className={real ? "fv-stage real" : "fv-stage"}>
          {!f ? <p role="status">{msg || "첨부한 증빙이 없습니다."}</p>
            : f.gone ? <p>보관 기간이 지나 내용을 지운 파일입니다.</p>
            : f.mime === "application/pdf" ? (
              <>
                <iframe key={f.id} className="fv-pdf" src={`/files/${f.id}#navpanes=0`} title={f.name} />
                {/* 휴대폰 브라우저는 화면 안에서 PDF 를 다 보여 주지 못한다(첫 장만·빈 칸) → 새 창으로 연다 */}
                <p className="fv-pdf-open"><a className="btn primary" href={`/files/${f.id}`} target="_blank" rel="noopener">PDF 열기</a></p>
              </>
            ) : broken === f.id ? <p role="alert">사진을 불러오지 못했습니다. 「내려받기」로 열어 주세요.</p> : (
              <button type="button" className="fv-img" onClick={() => setReal(!real)} aria-label={real ? "화면에 맞게 보기" : "원래 크기로 보기"}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img key={f.id} src={`/files/${f.id}`} alt={`${f.kind} ${f.name}`} onError={() => setBroken(f.id)} />
              </button>
            )}
        </div>
        <aside className="fv-side">
          {facts ? (
            <dl>
              <dt>P.NO</dt><dd>{facts.num}</dd>
              <dt>행사명</dt><dd>{facts.project}</dd>
              <dt>업체</dt><dd>{facts.company}</dd>
              <dt>공급가</dt><dd className="amt">{facts.supply}</dd>
              <dt>세액</dt><dd className="amt">{facts.taxAmount || "0"} <span className="muted">{facts.tax}</span></dd>
              <dt>지급 금액</dt><dd className="amt big">{facts.pay}</dd>
              <dt>입금 계좌</dt><dd>{facts.bank}<br />{facts.account}<br />{facts.holder}</dd>
              <dt>세부사항</dt><dd className="prewrap">{facts.remark}</dd>
            </dl>
          ) : msg && f ? <p role="status">{msg}</p> : null}
          {list.length > 1 && (
            <ul>
              {list.map((x) => (
                <li key={x.id}><button type="button" aria-current={x.id === f?.id || undefined} onClick={() => (setId(x.id), setReal(false))}>{x.kind} · {x.name}{x.late ? <span className="chip warn"> 승인 뒤 추가</span> : null}</button></li>
              ))}
            </ul>
          )}
        </aside>
      </div>
    </dialog>
  );
}

/** 목록·결재 대기의 「첨부 n」 */
export function FilesButton({ num, n }: { num: number; n: number }) {
  const [open, setOpen] = useState(false);
  if (!n) return null;
  return (
    <span className="sub">
      <button type="button" className="fv-open" onClick={() => setOpen(true)} aria-label={`P.NO ${num} 첨부 ${n}개 보기`}>첨부 {n}</button>
      {/* 창은 표 밖에 그린다: 칸 안에 두면 목록·휴대폰 카드의 칸 모양(글자 크기·링크 화살표)이 창까지 번진다 */}
      {open && createPortal(<FileViewer pay={num} onClose={() => setOpen(false)} />, document.body)}
    </span>
  );
}
