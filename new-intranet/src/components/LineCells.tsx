"use client";
import { createContext, useContext, useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveLineRow } from "@/app/(app)/projects/lineActions";
import { fmtAmount } from "@/lib/money";
import { rowLabel } from "@/lib/form";
import { previewAmounts, typed as n } from "./AmountFields";
import { AmountInput } from "./AmountInput";
import { CATE1_ETC as ETC1, isFreeCate2 } from "@/lib/cateRules";
import { KEYS, mergeRow, openClash, sameVals, takeOther, type Clash, type Key, type Vals } from "@/lib/lineMerge";
import { STALE_MSG, isStaleVersion } from "@/lib/staleVersion";
import { lockTable, markStaleRows, takeLine, watchLeft, watchRow, type KeptLine, type KeptNew } from "@/lib/rowKeep";
import { ClashNote } from "./ClashNote";
import { REFILLED } from "./ActionForm";

type C1 = { cate_num: number; cate_title: string };
type C2 = { NUM: number; CATE_NUM: string; SUBCATE_TIT: string };
export const Cates = createContext<{ c1: C1[]; c2: C2[] }>({ c1: [], c2: [] });

/** 표의 줄들이 함께 쓰는 분류 목록. 소분류 고르기 목록(datalist)은 대분류마다 하나씩만 그린다 */
export function LineCates({ cate1, cate2, children }: { cate1: C1[]; cate2: C2[]; children: React.ReactNode }) {
  return (
    <Cates.Provider value={{ c1: cate1, c2: cate2 }}>
      {cate1.map((c) => (
        <datalist key={c.cate_num} id={`sub-${c.cate_num}`}>
          {cate2.filter((x) => Number(x.CATE_NUM) === c.cate_num && !isFreeCate2(x.NUM)).map((x) => <option key={x.NUM} value={x.SUBCATE_TIT} />)}
        </datalist>
      ))}
      {children}
    </Cates.Provider>
  );
}

/**
 * 비고 칸과 「조정」 고르기 (조정 줄: 지급 없이 합계만 바로잡는 줄). 기존 줄 표(LineCells)와 새 줄(NewLineRows)이 함께 쓴다.
 * 실행가가 마이너스면 고르지 않아도 조정 줄이라 칸이 켜진 채 잠긴다. 조정 줄은 비고에 사유를 꼭 적는다(서버 rules.adjustReasonProblem 이 막는다).
 * 숨은 칸(prefix_adjust)이 "Y"/"" 를 늘 보내 「일괄 저장」에서 줄마다 하나씩 짝이 맞는다.
 */
export function AdjustRemark(props: {
  form: string; prefix: "l" | "n"; label: string; remark: string; onRemark: (s: string) => void;
  adj: boolean; onAdj: (b: boolean) => void; negative: boolean; fixed?: boolean; can?: boolean;
  /** 두 사람이 다르게 고친 비고·조정 표시 (LineCells) */
  mark?: (k: "remark" | "adj") => { "data-clash"?: string }; note?: (k: "remark" | "adj") => React.ReactNode;
}) {
  const on = props.adj || props.negative || !!props.fixed;
  const can = props.can !== false;
  return (
    <span className="adjust-remark">
      <input type="hidden" form={props.form} name={`${props.prefix}_adjust`} value={can && on ? "Y" : ""} />
      {can && (
        <label className="adjust-pick" {...props.mark?.("adj")} title={props.negative ? "실행가가 마이너스인 항목은 조정 항목입니다" : props.fixed ? "승인이 끝난 프로젝트에는 조정 항목만 더할 수 있습니다" : "지급 없이 합계만 바로잡는 항목 (페이먼트로 올리지 않습니다)"}>
          <input type="checkbox" checked={on} disabled={props.negative || props.fixed} onChange={(e) => props.onAdj(e.target.checked)} aria-label={rowLabel(props.label, "조정 항목으로")} />
          조정
        </label>
      )}
      {props.note?.("adj")}
      <input
        className={`cell in${can && on && !props.remark.trim() ? " need" : ""}`}
        form={props.form}
        name={`${props.prefix}_remark`}
        value={props.remark}
        onChange={(e) => props.onRemark(e.target.value)}
        maxLength={500}
        placeholder={can && on ? "사유 꼭 적기" : undefined}
        aria-label={rowLabel(props.label, can && on ? "조정 사유" : "비고")}
        {...props.mark?.("remark")}
      />
      {props.note?.("remark")}
    </span>
  );
}

/**
 * 줄에 적던 내용을 새로고침 너머로 넘기기(lib/rowKeep.ts). 기존 줄과 새 줄이 함께 쓴다.
 * now: 지금 적힌 것(적던 것이 없으면 null). refill: 화면이 열릴 때와 되살릴 것이 새로 확인될 때(저장됐는지 서버가 답함) 적어 둔 것이 있으면 채우고 true.
 * 그사이 이미 적기 시작한 항목은 덮지 않는다(적어 둔 것은 표 아래 알림에 남는다)
 */
export function useRowKeep(form: string, now: () => { line?: KeptLine; fresh?: KeptNew } | null, refill: () => boolean) {
  const cur = useRef(now);
  cur.current = now;
  const [refilled, setRefilled] = useState(false);
  useEffect(() => watchRow(() => {
    const r = cur.current();
    return r && { form, ...r };
  }), [form]);
  const fill = useRef(refill);
  fill.current = refill;
  useEffect(() => {
    // 꺼내 가면 다시 알림이 온다(rowKeep took): 두 번 채우지 않게 막는다
    let on = false;
    const run = (first?: boolean) => {
      if (on || (first !== true && cur.current())) return;
      on = true;
      if (fill.current()) setRefilled(true);
      on = false;
    };
    run(true);
    return watchLeft(() => run());
  }, []);
  // 되살린 내용은 아직 저장되지 않았다: 떠날까요 물음(InputGuard)이 이 폼을 적던 중으로 센다
  useEffect(() => {
    const el = refilled ? document.getElementById(form) : null;
    if (el instanceof HTMLFormElement) window.dispatchEvent(new CustomEvent<HTMLFormElement>(REFILLED, { detail: el }));
  }, [refilled, form]);
}

type Props = {
  form: string;
  pro: number;
  num: number;
  ver: string;
  cate1: number | null;
  cate1Name: string;
  cate2Name: string;
  price: number | null;
  qty: number | null;
  days: number | null;
  execute: number | null;
  company: string;
  remark: string;
  /** 「조정」으로 저장된 줄인가 (마이너스라서 조정 줄인 것은 execute 로 안다) */
  adjust: boolean;
  /** 조정 줄로 바꿀 수 있는 줄인가 (페이먼트에 묶인 줄은 못 바꾼다) */
  canAdjust: boolean;
  /** 줄 왼쪽 칸(선택 체크) 뒤, 분류 칸 앞에는 아무것도 없다. 저장 칸에 함께 놓을 단추(삭제) */
  children?: React.ReactNode;
};

const valsOf = (p: Props): Vals => ({
  c1: Number(p.cate1 ?? 0), t1: p.cate1 === ETC1 ? p.cate1Name : "", t2: p.cate2Name,
  price: fmtAmount(p.price), qty: fmtAmount(p.qty), days: fmtAmount(p.days), exe: fmtAmount(p.execute), company: p.company, remark: p.remark, adj: p.adjust,
});

/**
 * 페이먼트 표에서 줄을 바로 고치는 칸들 (옛 화면처럼 표 안에서 분류·금액·업체명·비고를 고친다).
 * 줄의 「수정」은 그 줄만 바로 저장하고(옛 화면의 줄 「수정」 단추. 이름도 옛 그대로), 화면을 옮기지 않아 다른 줄에 적던 내용이 남는다.
 * 칸들은 표 바깥의 「일괄 저장」 폼(form 속성)에도 속한다. 견적가·매출이익은 적는 대로 다시 계산해 보여 준다.
 * 소분류는 한 칸: 목록에서 고르거나 이름을 직접 적는다(서버가 목록의 이름과 같으면 그 소분류로 읽는다).
 */
export function LineCells(props: Props) {
  const router = useRouter();
  const cates = useContext(Cates);
  // base: 마지막으로 저장된(화면이 알고 있는) 내용과 그 지문. 적은 값이 base 와 다르면 아직 저장하지 않은 줄이다.
  const [base, setBase] = useState(() => ({ ver: props.ver, vals: valsOf(props) }));
  const [seen, setSeen] = useState(props.ver);
  const [v, setV] = useState<Vals>(base.vals);
  const [note, setNote] = useState<{ ok: boolean; msg: string } | null>(null);
  const [busy, start] = useTransition();
  const dirty = !sameVals(v, base.vals);
  // 되살리는 사이 다른 사람도 고쳐 아직 어느 쪽으로 할지 정하지 않은 칸들. 다른 사람 값은 base.vals(지금 저장된 내용)다
  const [clash, setClash] = useState<Clash>([]);
  const open = openClash(clash, v, base.vals);

  // 화면을 다시 불러와 줄 내용이 바뀌어 왔을 때: 적던 것이 없으면 새 내용을 받고, 적던 것이 있으면 그대로 둔다(저장할 때 겹침을 알려 준다)
  if (props.ver !== seen) {
    setSeen(props.ver);
    if (!dirty) {
      const next = { ver: props.ver, vals: valsOf(props) };
      setBase(next);
      setV(next.vals);
    }
  }

  useEffect(() => {
    if (!note?.ok) return;
    const t = setTimeout(() => setNote(null), note.msg.length > 20 ? 12000 : 2500);
    return () => clearTimeout(t);
  }, [note]);

  // 저장하지 않은 줄이 없어지면 「떠날까요?」 물음(InputGuard)을 푼다
  useEffect(() => {
    if (!dirty) window.dispatchEvent(new CustomEvent("p8:rowclean", { detail: props.form }));
  }, [dirty, props.form]);

  useRowKeep(props.form, () => (dirty ? { line: { num: props.num, ver: base.ver, base: base.vals, vals: v, ...(open.length ? { open } : {}) } } : null), () => {
    const now = valsOf(props);
    // 그사이 페이먼트에 묶여 「조정」을 바꿀 수 없게 됐으면 채우지 않는다: 저장해도 조정이 말없이 빠진다
    const k = takeLine(props.num, (x) => props.canAdjust || x.vals.adj === now.adj);
    if (!k || sameVals(k.vals, now)) return false;
    // 내가 고친 칸만 채운다. 그사이 다른 사람도 같은 칸을 고쳤으면 그 값을 칸 아래에 보이고, 처음 지문을 그대로 두어 저장할 때 한 번 더 겹침으로 알린다.
    // 저장이 거절되어 돌아온 것(told)은 이미 알렸으니 새 지문을 쓴다: 처음 지문이면 몇 번을 눌러도 저장되지 않는다
    const m = mergeRow(k.base, k.vals, now, k.open);
    setBase({ ver: m.clash.length && !k.told ? k.ver : props.ver, vals: now });
    setV(m.vals);
    setClash(m.clash);
    return !sameVals(m.vals, now);
  });

  const set = (k: Exclude<keyof Vals, "c1">) => (s: string) => setV((o) => ({ ...o, [k]: s }));
  const text = (k: "t1" | "t2" | "company" | "remark") => (e: React.ChangeEvent<HTMLInputElement>) => set(k)(e.target.value);

  const save = () => {
    const free = lockTable(); // 이 화면에서 저장은 한 번에 하나만 보낸다
    if (!free) return;
    const sent = v;
    start(async () => {
      let r;
      try {
        r = await saveLineRow({
          pro_num: props.pro, num: props.num, ver: base.ver,
          cate1: String(sent.c1), cate1_text: sent.t1, cate2_text: sent.t2,
          price: sent.price, qty: sent.qty, days: sent.days, execute: sent.exe, company: sent.company, remark: sent.remark,
          adjust: props.canAdjust && (sent.adj || n(sent.exe, true) < 0) ? "Y" : "",
        });
      } catch (e) {
        if (isStaleVersion(e)) markStaleRows(); // 새로고침 뒤 이 화면의 줄에 적던 내용을 다시 채운다
        r = { ok: false, msg: isStaleVersion(e) ? STALE_MSG : "저장하지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요." };
      } finally {
        free();
      }
      if (!r) return; // 로그인이 풀려 로그인 화면으로 옮겨 가는 중
      setNote({ ok: r.ok, msg: r.msg });
      if (r.ok) {
        // 화면에 남아 있던 이전 안내(「삭제했습니다」·빨간 오류)를 치운다
        window.dispatchEvent(new Event("p8:saved"));
        setBase({ ver: r.ver ?? base.ver, vals: sent });
        setClash([]);
        router.refresh(); // 합계·수익률을 다시 계산해 보여 준다. 다른 항목에 적던 내용은 남는다
      } else if (r.ver) {
        const ver = r.ver;
        setBase((b) => ({ ...b, ver })); // 다른 사람이 고친 항목: 한 번 더 누르면 내 내용으로 저장
      }
    });
  };

  const { expect, benefit } = previewAmounts({ price: v.price, qty: v.qty, days: v.days, execute: v.exe });
  const f = props.form;
  const etc1 = v.c1 === ETC1;
  const known = cates.c1.some((c) => c.cate_num === v.c1);
  const kept1 = Number(props.cate1 ?? 0);
  const keptGone = kept1 > 0 && !cates.c1.some((c) => c.cate_num === kept1);
  const name1 = etc1 ? v.t1 : cates.c1.find((c) => c.cate_num === v.c1)?.cate_title ?? props.cate1Name;
  const L = `${name1} ${v.t2}`.trim() || "이";
  const mark = (k: Key) => (open.includes(k) ? { "data-clash": "1" } : {});
  const cateName = (c: number) => cates.c1.find((x) => x.cate_num === c)?.cate_title ?? props.cate1Name;
  const clashNote = (k: Key) => {
    if (!open.includes(k)) return null;
    const x = KEYS.find((y) => y.k === k)!;
    return <ClashNote label={rowLabel(L, x.label)} other={x.show(base.vals, cateName)} onTake={() => setV((o) => takeOther(k, o, base.vals))} />;
  };
  return (
    <>
      <td className="pick">
        <input type="hidden" form={f} name="l_num" value={props.num} />
        <input type="hidden" form={f} name="l_ver" value={base.ver} />
        <select
          className="cell in"
          form={f}
          name="l_cate1"
          value={v.c1}
          title={name1}
          aria-label={rowLabel(L, "대분류")}
          {...mark("cate")}
          // 대분류를 바꾸면 소분류는 그 대분류의 목록에서 다시 고른다
          onChange={(e) => setV((o) => ({ ...o, c1: Number(e.target.value), t1: "", t2: "" }))}
        >
          {!known && v.c1 !== kept1 && <option value={v.c1}>{v.c1 ? props.cate1Name : "대분류 선택"}</option>}
          {/* 이 줄에 적혀 있던 대분류가 목록에 없으면(사용 중지·삭제) 다른 것으로 바꿨다가도 되돌릴 수 있게 남긴다 */}
          {keptGone && <option value={kept1}>{props.cate1Name}</option>}
          {cates.c1.map((c) => <option key={c.cate_num} value={c.cate_num}>{c.cate_title}</option>)}
        </select>
        {etc1 ? (
          <input className="cell in" form={f} name="l_cate1_text" value={v.t1} onChange={text("t1")} maxLength={45} placeholder="대분류 이름" aria-label={rowLabel(L, "대분류 이름")} />
        ) : (
          <input type="hidden" form={f} name="l_cate1_text" value="" />
        )}
      </td>
      <td className="pick">
        <input
          className="cell in"
          form={f}
          name="l_cate2_text"
          value={v.t2}
          onChange={text("t2")}
          list={etc1 ? undefined : `sub-${v.c1}`}
          maxLength={200}
          title={v.t2 || "목록에서 고르거나 이름을 직접 적습니다"}
          placeholder="소분류"
          aria-label={rowLabel(L, "소분류")}
          {...mark("cate")}
        />
        {clashNote("cate")}
      </td>
      <td><AmountInput className="cell n in" form={f} name="l_price" value={v.price} onValue={set("price")} neg aria-label={rowLabel(L, "단가")} {...mark("price")} />{clashNote("price")}</td>
      <td className="few"><AmountInput className="cell n in" form={f} name="l_qty" value={v.qty} onValue={set("qty")} aria-label={rowLabel(L, "수량")} {...mark("qty")} />{clashNote("qty")}</td>
      <td className="few"><AmountInput className="cell n in" form={f} name="l_days" value={v.days} onValue={set("days")} aria-label={rowLabel(L, "일수")} {...mark("days")} />{clashNote("days")}</td>
      <td><span className="cell n calc">{fmtAmount(expect)}</span></td>
      <td><AmountInput className="cell n in" form={f} name="l_execute" value={v.exe} onValue={set("exe")} neg aria-label={rowLabel(L, "실행가")} {...mark("exe")} />{clashNote("exe")}</td>
      <td><span className="cell n calc">{fmtAmount(benefit)}</span></td>
      <td><input className="cell in" form={f} name="l_company" value={v.company} onChange={text("company")} list="partner-names" maxLength={500} aria-label={rowLabel(L, "업체명")} {...mark("company")} />{clashNote("company")}</td>
      <td>
        <AdjustRemark form={f} prefix="l" label={L} remark={v.remark} onRemark={set("remark")} adj={v.adj} onAdj={(b) => setV((o) => ({ ...o, adj: b }))}
          negative={n(v.exe, true) < 0} can={props.canAdjust} mark={mark} note={clashNote} />
      </td>
      <td className="row-actions">
        <button
          type="button"
          className={`btn small row-save${dirty ? " primary" : ""}`}
          onClick={save}
          disabled={busy}
          data-unsaved={dirty ? f : undefined}
          title={dirty ? "이 항목에 고친 내용을 바로 저장합니다" : "이 항목만 바로 저장합니다 (고친 내용이 있으면 단추가 남색으로 바뀝니다)"}
          aria-label={rowLabel(L, "수정 저장")}
        >
          {busy ? "저장 중" : "수정"}
        </button>
        {props.children}
        {note && (
          <span className={`row-toast flash ${note.ok ? "msg" : "error"}`} role={note.ok ? "status" : "alert"}>
            {note.msg}
            {!note.ok && <button type="button" className="row-toast-x" onClick={() => setNote(null)} aria-label="안내 닫기">×</button>}
          </span>
        )}
      </td>
    </>
  );
}
