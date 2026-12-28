"use client";
import { createContext, useContext, useEffect, useRef, useState, useTransition } from "react";
import { saveCompany, saveLineRow } from "@/app/(app)/projects/lineActions";
import { fmtAmount } from "@/lib/money";
import { rowLabel } from "@/lib/form";
import { previewAmounts, typed as n } from "./AmountFields";
import { AmountInput } from "./AmountInput";
import { CATE1_ETC as ETC1, isFreeCate2 } from "@/lib/cateRules";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { adjustFits, BLANK, KEYS, mergeRow, openClash, sameVals, takeOther, type Clash, type Key, type Vals } from "@/lib/lineMerge";
import { mergeMine } from "@/lib/mergeMine";
import { STALE_MSG, isNotRun, isStaleVersion } from "@/lib/staleVersion";
import { keepLine, markStaleRows, newUuid, refreshTable, sendRow, takeLine, watchLeft, watchRow, type KeptLine, type KeptNew, type Outcome, type Sending } from "@/lib/rowKeep";
import { notify } from "@/lib/rowNotice";
import { ClashNote } from "./ClashNote";
import { ROWS } from "./ActionForm";

/** 겹친 칸 표시와, 그 칸을 설명하는 안내(ClashNote)의 id */
type Mark = { "data-clash"?: string; "aria-describedby"?: string };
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
  mark?: (k: "remark" | "adj") => Mark; note?: (k: "remark" | "adj") => React.ReactNode;
}) {
  const on = props.adj || props.negative || !!props.fixed;
  const can = props.can !== false;
  return (
    <span className="adjust-remark">
      <input type="hidden" form={props.form} name={`${props.prefix}_adjust`} value={can && on ? "Y" : ""} />
      {can && (
        <label className="adjust-pick" data-clash={props.mark?.("adj")["data-clash"]} title={props.negative ? "실행가가 마이너스인 항목은 조정 항목입니다" : props.fixed ? "승인이 끝난 프로젝트에는 조정 항목만 더할 수 있습니다" : "지급 없이 합계만 바로잡는 항목 (페이먼트로 올리지 않습니다)"}>
          {/* form: 표를 감싼 묶음 폼(GET)이 아니라 저장 폼에 속해야 「조정」만 바꿔도 적던 중으로 센다 */}
          <input type="checkbox" form={props.form} aria-describedby={props.mark?.("adj")["aria-describedby"]} checked={on} disabled={props.negative || props.fixed} onChange={(e) => props.onAdj(e.target.checked)} aria-label={rowLabel(props.label, "조정 항목으로")} />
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
 * now: 지금 적힌 것(적던 것이 없으면 null). refill: 화면이 열릴 때와 되살릴 것이 새로 확인될 때(저장됐는지 서버가 답함) 적어 둔 것이 있으면 채운다.
 * 그사이 이미 적기 시작한 항목은 덮지 않는다(적어 둔 것은 표 아래 알림에 남는다)
 */
export function useRowKeep(form: string, now: () => { line?: KeptLine; fresh?: KeptNew } | null, refill: () => void) {
  const cur = useRef(now);
  cur.current = now;
  const get = useRef(() => {
    const r = cur.current();
    return r && { form, ...r };
  });
  useEffect(() => watchRow(get.current), []);
  const fill = useRef(refill);
  fill.current = refill;
  // 꺼내 가면 다시 알림이 온다(rowKeep took): 두 번 채우지 않게 막는다
  const on = useRef(false);
  const run = useRef((first?: boolean) => {
    if (on.current || (first !== true && cur.current())) return;
    on.current = true;
    fill.current();
    on.current = false;
  });
  useEffect(() => {
    run.current(true);
    return watchLeft(() => run.current());
  }, []);
  // 다른 내용을 적고 있어 채우지 못했던 것은, 그 내용을 저장하거나 되돌리면 채운다
  const idle = now() === null;
  useEffect(() => {
    if (idle) run.current();
  }, [idle]);
  // 적기 시작했거나(되살린 것도) 저장돼 없어질 때마다 떠날까요 물음(InputGuard)이 저장하지 않은 줄을 다시 센다.
  // 예전엔 되살린 것을 처음 한 번만 알려, 저장한 뒤 남은 것을 또 채우면 묻지 않고 떠났다
  useEffect(() => {
    window.dispatchEvent(new CustomEvent(ROWS, { detail: form }));
  }, [idle, form]);
}

type Told = { ok: boolean; msg: string; unknown?: true; how?: Outcome };
/**
 * 항목 하나 저장(수정·등록·업체명 저장)을 보내고 결과를 안다. 셋이 이 함수 하나를 쓴다.
 * 답을 못 받았으면 실패로 짐작하지 않고 서버에 물어 정한다(Sending.outcome). 서버가 이 저장을 돌리지 않은 것이 확실할 때만 묻지 않는다.
 */
export async function sendOne<R extends Told>(s: Sending, button: string, call: () => Promise<R>): Promise<R | Told> {
  let r: R | Told | undefined;
  try {
    r = await call();
  } catch (e) {
    // 로그인이 풀리면 답이 아니라 「로그인 화면으로 옮기라」가 던져진다. 다시 던져야 화면이 옮겨 간다
    if (isRedirectError(e)) {
      s.away();
      throw e;
    }
    if (isStaleVersion(e)) markStaleRows(); // 새로고침 뒤 이 화면의 항목에 적던 내용을 다시 채운다
    r = isNotRun(e) ? { ok: false, msg: STALE_MSG } : undefined;
  }
  if (r && !r.unknown) return r;
  const how = await s.outcome();
  return how === "saved" ? { ok: true, how, msg: "저장했습니다. 답이 끊겨 서버에 저장된 것을 확인했습니다." }
    : { ok: false, how, msg: how === "not" ? `연결이 끊겨 저장되지 않았습니다. 「${button}」을 다시 눌러 주세요.` : "저장을 누른 지 하루가 지나 저장됐는지 알 수 없습니다. 표를 확인해 주세요." };
}

type Props = {
  form: string;
  pro: number;
  num: number;
  ver: string;
  /** 저장된 내용(lineMerge.rowVals). cate1Name: 저장된 대분류 이름(분류 목록에 없을 때 보인다) */
  vals: Vals;
  cate1Name: string;
  /** 조정 줄로 바꿀 수 있는 줄인가 (페이먼트에 묶인 줄은 못 바꾼다) */
  canAdjust: boolean;
  /** 줄 왼쪽 칸(선택 체크) 뒤, 분류 칸 앞에는 아무것도 없다. 저장 칸에 함께 놓을 단추(삭제) */
  children?: React.ReactNode;
};

/**
 * 페이먼트 표에서 줄을 바로 고치는 칸들 (옛 화면처럼 표 안에서 분류·금액·업체명·비고를 고친다).
 * 줄의 「수정」은 그 줄만 바로 저장하고(옛 화면의 줄 「수정」 단추. 이름도 옛 그대로), 화면을 옮기지 않아 다른 줄에 적던 내용이 남는다.
 * 칸들은 표 바깥의 「일괄 저장」 폼(form 속성)에도 속한다. 견적가·매출이익은 적는 대로 다시 계산해 보여 준다.
 * 소분류는 한 칸: 목록에서 고르거나 이름을 직접 적는다(서버가 목록의 이름과 같으면 그 소분류로 읽는다).
 */
export function LineCells(props: Props) {
  const cates = useContext(Cates);
  // base: 화면이 알고 있는 저장된 내용(vals)과 그 지문(latest). 적은 값이 base 와 다르면 아직 저장하지 않은 줄이다.
  // ver: 겹친 칸을 정하기 전에 보낼 지문. 옛 지문이면 서버가 한 번 더 겹침으로 알린다
  const [base, setBase] = useState(() => ({ ver: props.ver, latest: props.ver, vals: props.vals }));
  const [seen, setSeen] = useState(props.ver);
  const [v, setV] = useState<Vals>(base.vals);
  const [busy, start] = useTransition();
  const dirty = !sameVals(v, base.vals);
  // 다른 사람도 고쳐 아직 어느 쪽으로 할지 정하지 않은 칸들. 다른 사람 값은 base.vals(지금 저장된 내용)다
  const [clash, setClash] = useState<Clash>([]);
  const open = openClash(clash, v, base.vals);
  /** 겹친 칸을 모두 정했으면 지금 저장된 내용의 지문을 보낸다 */
  const ver = open.length ? base.ver : base.latest;

  /**
   * 저장된 내용이 now 로 바뀌었다(다른 사람이 고침·저장이 거절됨·되살림): 내가 고친 칸만 남기고 나머지는 새 값으로 바꾼다. 지문만 바꾸면 남이 고친 칸을 옛 값으로 덮는다.
   * told: 겹침을 이미 알렸다(한 번 더 누르면 저장된다). 아니면 옛 지문을 두어 저장할 때 알린다
   */
  const rebase = (from: Pick<KeptLine, "ver" | "base">, mine: Vals, before: Clash, now: Vals, latest: string, told: boolean) => {
    const m = mergeRow(from.base, mine, now, before);
    setBase({ ver: m.clash.length && !told ? from.ver : latest, latest, vals: now });
    setV(m.vals);
    setClash(m.clash);
    return !sameVals(m.vals, now);
  };

  // 화면을 다시 불러와 줄 내용이 바뀌어 왔을 때
  if (props.ver !== seen) {
    setSeen(props.ver);
    if (props.ver !== base.latest || !dirty) rebase({ ver, base: base.vals }, v, open, props.vals, props.ver, false);
  }

  const cateName = (c: number) => cates.c1.find((x) => x.cate_num === c)?.cate_title ?? props.cate1Name;
  const cateText = (x: Vals) => KEYS[0].show(x, cateName);
  const draft = (): KeptLine => ({ num: props.num, ver, name: cateText(base.vals), base: base.vals, vals: v, ...(open.length ? { open } : {}), ...(KEYS[0].same(base.vals, v) ? {} : { cate: cateText(v) }) });
  useRowKeep(props.form, () => (dirty ? { line: draft() } : null), () => {
    // 고치지 않은 조정이 달라진 것은 새 값을 따른다
    const k = takeLine(props.num, (x) => adjustFits(props.canAdjust, x.base, x.vals, props.vals));
    if (k && !sameVals(k.vals, props.vals)) rebase(k, k.vals, k.open ?? [], props.vals, props.ver, !!k.told);
  });
  // 고치는 사이 다른 사람이 페이먼트에 묶어 고른 「조정」을 저장할 수 없게 됐다: 되살릴 때와 같이 표에서 빼고 표 아래에서 알린다
  const stuck = !adjustFits(props.canAdjust, base.vals, v, props.vals);
  const out = useRef<KeptLine | null>(null);
  useEffect(() => {
    if (stuck) {
      out.current = draft();
      setBase({ ver: props.ver, latest: props.ver, vals: props.vals });
      setV(props.vals);
      setClash([]);
    } else if (out.current) {
      // 칸을 비운 뒤에 알린다: 먼저 알리면 「지금 이 항목에 다른 내용을 적고 있다」로 읽힌다
      keepLine(props.form, out.current);
      out.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stuck]);

  const set = (k: Exclude<keyof Vals, "c1">) => (s: string) => setV((o) => ({ ...o, [k]: s }));
  const text = (k: "t1" | "t2" | "company" | "remark") => (e: React.ChangeEvent<HTMLInputElement>) => set(k)(e.target.value);

  const save = () => {
    const once = newUuid();
    const s = sendRow(once, { num: props.num }); // 이 화면에서 저장은 한 번에 하나만 보낸다
    if (!s) return;
    notify(null);
    start(async () => {
      const r: Told & { ver?: string; now?: Vals } = await sendOne(s, "수정", () => saveLineRow({
        pro_num: props.pro, num: props.num, ver, once,
        cate1: String(v.c1), cate1_text: v.t1, cate2_text: v.t2,
        price: v.price, qty: v.qty, days: v.days, execute: v.exe, company: v.company, remark: v.remark,
        adjust: props.canAdjust && (v.adj || n(v.exe, true) < 0) ? "Y" : "",
      }));
      if (r.ok) {
        const vals = r.now ?? v, latest = r.ver ?? base.latest;
        setBase({ ver: latest, latest, vals });
        setV(vals);
        setClash([]);
        // 화면에 남아 있던 이전 안내(「삭제했습니다」·빨간 오류)를 치운다
        window.dispatchEvent(new Event("p8:saved"));
        notify({ ok: true, msg: r.msg, name: L });
      } else if (r.now && r.ver) {
        const left = rebase({ ver, base: base.vals }, v, open, r.now, r.ver, true);
        notify(left ? { ok: false, msg: r.msg, name: L } : { ok: true, msg: "다른 사람이 이미 같은 내용으로 고쳐 두었습니다.", name: L });
      } else notify({ ok: false, msg: r.msg, name: L });
      s.done();
      if (r.ok) refreshTable(); // 합계·수익률을 다시 계산해 보여 준다. 다른 항목에 적던 내용은 남는다
    });
  };

  const { expect, benefit } = previewAmounts({ price: v.price, qty: v.qty, days: v.days, execute: v.exe });
  const f = props.form;
  const etc1 = v.c1 === ETC1;
  const known = cates.c1.some((c) => c.cate_num === v.c1);
  const kept1 = props.vals.c1;
  const keptGone = kept1 > 0 && !cates.c1.some((c) => c.cate_num === kept1);
  const name1 = etc1 ? v.t1 : cates.c1.find((c) => c.cate_num === v.c1)?.cate_title ?? props.cate1Name;
  const L = `${name1} ${v.t2}`.trim() || "이";
  const noteId = (k: Key) => `clash-${props.num}-${k}`;
  const mark = (k: Key): Mark => (open.includes(k) ? { "data-clash": "1", "aria-describedby": noteId(k) } : {});
  const clashNote = (k: Key) => {
    if (!open.includes(k)) return null;
    const x = KEYS.find((y) => y.k === k)!;
    return <ClashNote id={noteId(k)} label={rowLabel(L, x.label)} other={x.show(base.vals, cateName)} onTake={() => (setV((o) => takeOther(k, o, base.vals)), setClash((c) => c.filter((y) => y !== k)))} />;
  };
  return (
    <>
      <td className="pick">
        <input type="hidden" form={f} name="l_num" value={props.num} />
        <input type="hidden" form={f} name="l_ver" value={ver} />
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
          <input className="cell in" form={f} name="l_cate1_text" value={v.t1} onChange={text("t1")} maxLength={45} placeholder="대분류 이름" aria-label={rowLabel(L, "대분류 이름")} {...mark("cate")} />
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
          data-unsaved={dirty ? f : undefined}
          title={dirty ? "이 항목에 고친 내용을 바로 저장합니다" : "이 항목만 바로 저장합니다 (고친 내용이 있으면 단추가 남색으로 바뀝니다)"}
          aria-label={rowLabel(L, "수정 저장")}
        >
          {busy ? "저장 중" : "수정"}
        </button>
        {props.children}
      </td>
    </>
  );
}

/**
 * 승인이 끝난 프로젝트의 줄에서 관리팀·대표가 업체명만 고치는 칸. 다른 칸은 고칠 수 없다.
 * LineCells 와 같은 길(rowKeep)로 적어 두고 그 자리에서 저장한다: 폼으로 보내면 화면이 새로 그려져 다른 항목에 적던 업체명이 사라졌다.
 * 칸에 name 이 없어 「일괄 저장」이 보내는 값에는 들지 않는다(KeptLine.own)
 */
export function CompanyCell({ form, pro, num, name, company }: { form: string; pro: number; num: number; name: string; company: string }) {
  const [base, setBase] = useState(company);
  const [seen, setSeen] = useState(company);
  const [v, setV] = useState(company);
  const [clash, setClash] = useState(false);
  const [busy, start] = useTransition();
  const same = (a: string, b: string) => a.trim() === b.trim();
  const dirty = !same(v, base);
  const open = clash && dirty;
  /** 저장된 업체명이 now 로 바뀌었다: 내가 고치지 않았으면 새 값을, 둘 다 고쳤으면 내 값을 두고 다른 사람 값을 보인다 */
  const rebase = (from: string, mine: string, before: boolean, now: string) => {
    const m = mergeMine(from, mine, now, same, before);
    setBase(now);
    setV(m.value);
    setClash(m.clash !== undefined);
    return !same(m.value, now);
  };
  if (company !== seen) {
    setSeen(company);
    rebase(base, v, open, company);
  }
  useRowKeep(form, () => (dirty ? { line: { num, ver: "", name, own: true, base: { ...BLANK, company: base }, vals: { ...BLANK, company: v }, ...(open ? { open: ["company"] } : {}) } } : null), () => {
    // 승인 전에 다른 칸까지 고치던 것이면 채우지 않는다: 업체명만 저장되고 나머지가 말없이 빠진다
    const k = takeLine(num, (x) => KEYS.every((y) => y.k === "company" || y.same(x.base, x.vals)));
    if (k) rebase(k.base.company, k.vals.company, !!k.open?.length, company);
  });
  const L = name || "이";
  const save = () => {
    const once = newUuid();
    const s = sendRow(once, { num });
    if (!s) return;
    notify(null);
    start(async () => {
      const r: Told & { now?: string } = await sendOne(s, "저장", () => saveCompany({ pro_num: pro, num, was: base, company: v, once }));
      if (r.ok) {
        setBase(v);
        setClash(false);
        window.dispatchEvent(new Event("p8:saved"));
      } else if (r.now !== undefined) rebase(base, v, open, r.now);
      notify({ ok: r.ok, msg: r.msg, name: L });
      s.done();
      if (r.ok) refreshTable();
    });
  };
  const id = `clash-${num}-co`;
  return (
    <span className="inline">
      <input className="cell in" form={form} value={v} onChange={(e) => setV(e.target.value)} list="partner-names" maxLength={45} placeholder="업체명" title="승인이 끝난 프로젝트라 관리팀·대표만 업체명을 고칠 수 있습니다" aria-label={rowLabel(L, "업체명")} {...(open ? { "data-clash": "1", "aria-describedby": id } : {})} />
      <button className={`btn small${dirty ? " primary" : ""}`} type="button" onClick={save} data-unsaved={dirty ? form : undefined} aria-label={rowLabel(L, "업체명 저장")}>{busy ? "저장 중" : "저장"}</button>
      {open && <ClashNote id={id} label={rowLabel(L, "업체명")} other={base} onTake={() => (setV(base), setClash(false))} />}
    </span>
  );
}
