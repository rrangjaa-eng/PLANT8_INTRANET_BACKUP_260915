"use client";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useTransition } from "react";
import { ClashNote } from "./ClashNote";
import { useKeepGroup, useKeptValue, useSettled } from "./keepGroup";
import { GoneOption } from "./GoneOption";
import { movedAway, reloadIfOld } from "./FormKeeper";
import { because, leave } from "./leftOver";
import { Toast } from "./Toast";
import { useRouter } from "next/navigation";
import { saveLineRow } from "@/app/(app)/projects/lineActions";
import { fmtAmount } from "@/lib/money";
import { rowLabel } from "@/lib/form";
import { previewAmounts, typed as n } from "./AmountFields";
import { AmountInput } from "./AmountInput";
import { CATE1_ETC as ETC1, isFreeCate2 } from "@/lib/cateRules";
import { cate1Of, isAdjust, KEYS, mergeRow, openClash, sameVals, takeOther, tellRow, type Clash, type Key, type Vals } from "@/lib/lineMerge";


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


/** 이 폼의 저장이 가 있는가: 폼의 data-busy(FormKeeper·ActionForm 이 달고 뗀다)를 본다 */
export function useFormBusy(form: string): boolean {
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const f = document.getElementById(form);
    if (!f) return;
    const see = () => setBusy(f.dataset.busy === "1");
    const o = new MutationObserver(see);
    o.observe(f, { attributes: true, attributeFilter: ["data-busy"] });
    see();
    return () => o.disconnect();
  }, [form]);
  return busy;
}

/** row: 아직 등록하지 않은 항목의 이름(「새 2번째」). 여러 항목이 함께 틀려 안내가 쌓일 때 어느 것인지 앞에 적는다. 등록된 항목은 서버가 글에 이름을 적어 준다 */
type Said = { ok: boolean; msg: string; row?: string } | null;
/**
 * 줄이 표에 알리는 것. say: 줄 저장 결과 안내(그 줄이 화면에서 빠져도 남는다: 새 줄은 등록되면 빠지므로, 줄이 안내를 쥐면 팀장 승인이 풀렸다는 말이 함께 사라졌다. 5차 검토 67).
 * show: 검색 조건에 맞지 않아도 보일 항목(5차 검토 69)
 */
type Board = { said: ReadonlyMap<string, Said>; say: (key: string, note: Said) => void; shown: ReadonlySet<number>; show: (num: number) => void };
export const LineBoard = createContext<Board>({ said: new Map(), say: () => {}, shown: new Set(), show: () => {} });

/** 줄 안내 하나. 잘된 안내는 몇 초 뒤 스스로 사라지고, 오류는 닫을 때까지 남는다 */
function LineNote({ note, onClose }: { note: NonNullable<Said>; onClose: () => void }) {
  const close = useRef(onClose);
  useLayoutEffect(() => { close.current = onClose; });
  useEffect(() => {
    if (!note.ok) return;
    // 휴대폰 「전체」 메뉴 같은 대화창이 열려 있으면 안내가 그 뒤에 가려 있다: 닫힌 뒤부터 다시 잰다(5차 화면 확인)
    let t = 0;
    const start = () => {
      window.clearTimeout(t);
      t = window.setTimeout(() => { if (!document.querySelector("dialog[open]")) close.current(); }, note.msg.length > 20 ? 12000 : 2500);
    };
    start();
    document.addEventListener("close", start, true); // 대화창의 close 는 위로 올라오지 않아 내려가는 길에서 듣는다
    return () => {
      window.clearTimeout(t);
      document.removeEventListener("close", start, true);
    };
  }, [note]);
  return <Toast tone={note.ok ? "msg" : "error"} onClose={note.ok ? undefined : onClose}>{note.row ? `${note.row} 항목: ` : ""}{note.msg}</Toast>;
}

/**
 * 표의 몸통. 「일괄 저장」이 가 있는 동안은 칸을 만지지 못하게 한다: 그때 적은 것은 보낸 저장에 들지 않았는데, 저장이 끝나면 저장된 줄로 정리되어 사라졌다(2차 검토 13).
 * show: 방금 뜬 안내가 가리키는 항목(주소의 showline).
 */
export function LineBody({ form, show = 0, children }: { form: string; show?: number; children: React.ReactNode }) {
  const busy = useFormBusy(form);
  const [said, setSaid] = useState<ReadonlyMap<string, Said>>(new Map());
  const [shown, setShown] = useState<ReadonlySet<number>>(() => new Set(show ? [show] : []));
  const [seen, setSeen] = useState(show);
  if (show !== seen) {
    setSeen(show);
    if (show) setShown(new Set([...shown, show]));
  }
  const say = useCallback((key: string, note: Said) => setSaid((m) => {
    if (!note && !m.has(key)) return m;
    const next = new Map(m);
    next.delete(key);
    if (note) next.set(key, note);
    return next;
  }), []);
  const add = useCallback((num: number) => setShown((s) => new Set([...s, num])), []);
  const board = useMemo(() => ({ said, say, shown, show: add }), [said, say, shown, add]);
  return (
    <LineBoard.Provider value={board}>
      <tbody inert={busy} aria-busy={busy || undefined}>{children}</tbody>
      {[...said].map(([k, x]) => x && <LineNote key={k} note={x} onClose={() => say(k, null)} />)}
    </LineBoard.Provider>
  );
}

const Hold = createContext<(on: boolean) => void>(() => {});
const Hidden = createContext(false);
/**
 * 표에서 바로 고치는 줄. out: 지금 검색 조건에 맞지 않는 줄이다. 화면에서 숨기되, 적던 내용이나 안내가 있으면 보인다.
 * 예전엔 서버가 조건에 맞는 줄만 그려, 고치던 줄의 업체명·분류를 다른 사람이 바꾸면 줄째로 없어지며 적던 내용이 말없이 사라졌다(2차 검토 5).
 */
export function LineRow({ out, className, children }: { out: boolean; className?: string; children: React.ReactNode }) {
  const [held, hold] = useState(false);
  const off = out && !held;
  return <Hold.Provider value={hold}><Hidden.Provider value={off}><tr className={className} hidden={off} data-keep-own="">{children}</tr></Hidden.Provider></Hold.Provider>;
}
/**
 * LineRow 안에서 고르거나 누르는 것은 이 안에 둔다: 줄이 숨으면 함께 없앤다.
 * 숨긴 줄의 체크 상자를 그대로 두면 보이지 않는 항목이 「그룹페이먼트」에 섞여 갔다(3차 검토 3).
 */
export function WhenShown({ children }: { children: React.ReactNode }) {
  return useContext(Hidden) ? null : <>{children}</>;
}

/**
 * 비고 칸과 「조정」 고르기 (조정 줄: 지급 없이 합계만 바로잡는 줄). 기존 줄 표(LineCells)와 새 줄(NewLineRows)이 함께 쓴다.
 * 고르는 칸은 저장 폼에 속하되 이름이 없다: 폼에 속해야 「조정」만 바꾼 것도 적던 내용으로 안다(5차 검토 9). 보내는 것은 숨은 칸이다.
 * 실행가가 마이너스면 고르지 않아도 조정 줄이라 칸이 켜진 채 잠긴다. 조정 줄은 비고에 사유를 꼭 적는다(서버 rules.adjustReasonProblem 이 막는다).
 * 숨은 칸(prefix_adjust)이 "Y"/"" 를 늘 보내 「일괄 저장」에서 줄마다 하나씩 짝이 맞는다.
 */
export function AdjustRemark(props: {
  form: string; prefix: "l" | "n"; label: string; remark: string; onRemark: (s: string) => void;
  adj: boolean; onAdj: (b: boolean) => void; negative: boolean; fixed?: boolean; can?: boolean;
  /** 두 사람이 다르게 고친 비고, 실행가·조정 표시 (LineCells) */
  mark?: (k: "remark" | "exe") => { "data-clash"?: string }; note?: (k: "remark") => React.ReactNode;
}) {
  const on = props.adj || props.negative || !!props.fixed;
  const can = props.can !== false;
  return (
    <span className="adjust-remark">
      <input type="hidden" form={props.form} name={`${props.prefix}_adjust`} value={can && on ? "Y" : ""} />
      {can && (
        <label className="adjust-pick" {...props.mark?.("exe")} title={props.negative ? "실행가가 마이너스인 항목은 조정 항목입니다" : props.fixed ? "승인이 끝난 프로젝트에는 조정 항목만 더할 수 있습니다" : "지급 없이 합계만 바로잡는 항목 (페이먼트로 올리지 않습니다)"}>
          <input type="checkbox" form={props.form} checked={on} disabled={props.negative || props.fixed} onChange={(e) => props.onAdj(e.target.checked)} aria-label={rowLabel(props.label, "조정 항목으로")} />
          조정
        </label>
      )}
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
  /** 검색 조건에 맞지 않는 줄 (LineRow) */
  out: boolean;
  /** 줄 왼쪽 칸(선택 체크) 뒤, 분류 칸 앞에는 아무것도 없다. 저장 칸에 함께 놓을 단추(삭제) */
  children?: React.ReactNode;
};

const valsOf = (p: Props): Vals => ({
  c1: Number(p.cate1 ?? 0), n1: p.cate1Name, t1: p.cate1 === ETC1 ? p.cate1Name : "", t2: p.cate2Name,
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
  const { said, say, shown } = useContext(LineBoard);
  const note = said.get(`line:${props.num}`) ?? null;
  const setNote = (x: Said) => say(`line:${props.num}`, x);
  const [busy, start] = useTransition();
  const dirty = !sameVals(v, base.vals);

  // 두 사람이 다르게 고쳐 아직 정하지 않은 칸들. 다른 사람 값은 base.vals(지금 저장된 내용)다
  const [clash, setClash] = useState<Clash>([]);

  /** 내가 적던 것(mine, 연 때의 값 orig)을 지금 저장된 내용(now) 위에 합친다(동시-12) */
  const merge = (orig: Vals, mine: Vals, now: Vals, before: Clash) => {
    const m = mergeRow(orig, mine, now, before, props.canAdjust);
    setV(m.vals);
    setClash(m.clash);
    if (m.adjLost) setAdjLost(mine.adj ? "조정 항목으로 바꾸기" : "조정 항목에서 빼기");
  };
  // 그사이 페이먼트에 묶여 바꿀 수 없게 된 「조정」: 바꾸려던 것을 못 채운 내용으로 알린다
  const [adjLost, setAdjLost] = useState("");
  // 화면을 다시 불러와 줄 내용이 바뀌어 왔을 때(남이 저장함·「수정」이 지문 때문에 거절된 뒤 새로 받음):
  // 적던 것이 없으면 새 내용을 받고, 적던 것이 있으면 내가 고친 칸만 남기고 나머지는 새 값으로 바꾼다
  if (props.ver !== seen) {
    setSeen(props.ver);
    const now = valsOf(props);
    setBase({ ver: props.ver, vals: now });
    merge(base.vals, v, now, openClash(clash, v, base.vals));
  }

  // 적던 줄이 지워지거나 잠겨 화면에서 빠지면 FormKeeper 가 이 글을 남긴다(내가 지운 줄은 빼고: 삭제 폼의 data-drops)
  const cateName = (c: number) => cates.c1.find((x) => x.cate_num === c)?.cate_title;
  const title = [props.cate1Name, props.cate2Name, props.company].map((x) => x.trim()).filter(Boolean).join(" · ") || "이름 없는";
  const tell = () => tellRow(title, base.vals, v, cateName);
  useEffect(() => {
    if (!adjLost) return;
    leave(`line:${props.num}:adjust`, because("locked", [`「${title}」 항목: ${adjLost}`]));
    setAdjLost("");
  }, [adjLost, props.num, title]);
  // 빠진 줄은 저장하지 않은 줄이 아니다: 「떠날까요?」 물음을 다시 센다
  useEffect(() => () => { window.dispatchEvent(new CustomEvent("p8:rowclean", { detail: props.form })); }, [props.form]);

  // 「일괄 저장」이 거절되거나 로그인이 풀렸다 돌아왔을 때: 줄 번호로 찾아 이 줄에 적던 것만 돌려받는다(차례로 찾으면 줄이 지워졌을 때 옆 줄에 들어간다)
  useKeepGroup({
    key: `line:${props.num}`,
    form: () => document.getElementById(props.form) as HTMLFormElement | null,
    get: () => (dirty ? { orig: base.vals, mine: v, open: openClash(clash, v, base.vals) } : null),
    put: (orig, mine, before) => {
      merge(orig as Vals, mine as Vals, base.vals, (before as Clash) ?? []);
      return true;
    },
    tell,
  });

  // 다른 사람 값과 같게 적은 칸은 정한 것이다
  useSettled(clash.length > 0, () => {
    const rest = openClash(clash, v, base.vals);
    if (rest.length < clash.length) setClash(rest);
  });

  // 저장하지 않은 줄이 없어지면 「떠날까요?」 물음(InputGuard)을 푼다
  useEffect(() => {
    if (!dirty) window.dispatchEvent(new CustomEvent("p8:rowclean", { detail: props.form }));
  }, [dirty, props.form]);

  const held = dirty || note !== null || shown.has(props.num);
  const hold = useContext(Hold);
  useLayoutEffect(() => hold(held), [hold, held]);

  const set = (k: Exclude<keyof Vals, "c1" | "n1" | "adj">) => (s: string) => setV((o) => ({ ...o, [k]: s }));
  const text = (k: "t1" | "t2" | "company" | "remark") => (e: React.ChangeEvent<HTMLInputElement>) => set(k)(e.target.value);

  const save = () => {
    if (busy) return;
    const sent = v;
    start(async () => {
      let r;
      try {
        r = await saveLineRow({
          pro_num: props.pro, num: props.num, ver: base.ver,
          cate1: String(sent.c1), cate1_text: sent.t1, cate2_text: sent.t2,
          price: sent.price, qty: sent.qty, days: sent.days, execute: sent.exe, company: sent.company, remark: sent.remark,
          adjust: props.canAdjust && isAdjust(sent) ? "Y" : "",
        });
      } catch (e) {
        if (reloadIfOld(e)) return;
        if (movedAway(e)) return; // 로그인 화면이나 목록으로 옮겨 가는 중: 적던 것은 FormKeeper 가 되채우거나 알린다
        r = { ok: false, msg: `「${title}」 항목: 저장하지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.` };
      }
      setNote({ ok: r.ok, msg: r.msg });
      if (r.ok) {
        // 화면에 남아 있던 이전 안내(「삭제했습니다」·빨간 오류)를 치운다
        window.dispatchEvent(new Event("p8:saved"));
        setBase({ ver: r.ver ?? base.ver, vals: sent });
        setClash([]);
        router.refresh(); // 합계·수익률을 다시 계산해 보여 준다. 다른 항목에 적던 내용은 남는다
      } else if (r.stale) {
        // 다른 사람이 고친 항목(저장 앞에서 알았든 잠근 뒤에 알았든 서버가 stale 로 알린다): 새 내용을 받아 와 내가 고친 칸만 남긴다(위 props.ver 바뀜). 예전처럼 한 번 더 누르면 남의 것을 덮던 길은 없다
        router.refresh();
      }
    });
  };

  // 겹친 칸: 노랗게 칠하고 칸 아래에 다른 사람 값과 「그 값으로」. 안내 글(note)을 닫거나 화면을 다시 불러와도 정할 때까지 남는다
  const open = openClash(clash, v, base.vals);
  const mark = (k: Key) => (open.includes(k) ? { "data-clash": "1" } : {});
  const clashNote = (k: Key) => {
    if (!open.includes(k)) return null;
    const x = KEYS.find((y) => y.k === k)!;
    return <ClashNote label={rowLabel(L, x.label)} other={x.show(base.vals, cateName)} onTake={() => { setV((o) => takeOther(k, o, base.vals)); setClash((c) => c.filter((y) => y !== k)); }} />;
  };
  const { expect, benefit } = previewAmounts({ price: v.price, qty: v.qty, days: v.days, execute: v.exe });
  const f = props.form;
  const etc1 = v.c1 === ETC1;
  const ids = cates.c1.map((c) => c.cate_num);
  const kept1 = Number(props.cate1 ?? 0);
  const name1 = cate1Of(v, cateName);
  const L = `${name1} ${v.t2}`.trim() || "이";
  if (props.out && !held) return null; // 숨은 줄은 칸도 두지 않는다(보이지 않는 칸의 형식 오류가 저장을 막지 않게)
  return (
    <>
      <td className="pick">
        <input type="hidden" form={f} name="l_num" value={props.num} />
        <input type="hidden" form={f} name="l_ver" value={base.ver} />
        <input type="hidden" form={f} name="l_dirty" value={dirty ? "Y" : ""} />
        <select
          className="cell in"
          form={f}
          name="l_cate1"
          value={v.c1}
          title={name1}
          aria-label={rowLabel(L, "대분류")}
          {...mark("cate")}
          // 대분류를 바꾸면 소분류는 그 대분류의 목록에서 다시 고른다
          onChange={(e) => setV((o) => ({ ...o, c1: Number(e.target.value), n1: e.target.selectedOptions[0]?.text, t1: "", t2: "" }))}
        >
          {/* 쥔 값의 선택지는 늘 둔다: 없으면 브라우저가 첫 선택지를 고른 것처럼 보이고 보낸다(5차 검토 29) */}
          {(!kept1 || !v.c1) && <option value={0}>{(!kept1 && props.cate1Name) || "대분류 선택"}</option>}
          {/* 이 줄에 적혀 있던 대분류가 목록에 없으면(사용 중지·삭제) 다른 것으로 바꿨다가도 되돌릴 수 있게 남긴다 */}
          {kept1 > 0 && <GoneOption value={kept1} list={ids} name={props.cate1Name} saved />}
          {v.c1 > 0 && v.c1 !== kept1 && <GoneOption value={v.c1} list={ids} name={name1} />}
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
        {props.out && <small className="muted">검색 조건에 맞지 않는 항목입니다.{dirty ? " 적던 내용이 있어 함께 보입니다." : ""}</small>}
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
      </td>
    </>
  );
}

/**
 * 승인이 끝난 프로젝트에서 관리팀·대표가 업체명만 고치는 칸과 「저장」. 적는 칸은 표 안에, 폼(co-번호)은 표 바깥에 있다.
 * 다른 묶음 값과 같은 규칙(useKeptValue)으로 되채우고 겹침을 보인다: 예전엔 남이 먼저 고치면 적던 이름이 말없이 사라졌다(5차 검토 14).
 */
export function CompanyFix({ num, company, label }: { num: number; company: string; label: string }) {
  const tell = (x: string) => `「${label}」 항목: 업체명 ${x.trim() || "(빈칸)"}`;
  const same = (a: string, b: string) => a.trim() === b.trim();
  const { box, val, setVal, clash, take } = useKeptValue<string>({ key: `co:${num}`, now: company, same, tell });
  return (
    <>
      <span className="inline" data-keep-own="">
        <input ref={box as React.RefObject<HTMLInputElement>} className="cell in" form={`co-${num}`} name="company" value={val} onChange={(e) => setVal(e.target.value)} list="partner-names" maxLength={45} required placeholder="업체명" title="승인이 끝난 프로젝트라 관리팀·대표만 업체명을 고칠 수 있습니다" aria-label={`${label} 항목 업체명`} {...(clash === null ? {} : { "data-clash": "1" })} />
        <button className="btn small" type="submit" form={`co-${num}`} aria-label={`${label} 항목 업체명 저장`}>저장</button>
      </span>
      {clash !== null && <ClashNote label={`${label} 항목 업체명`} other={clash} onTake={take} />}
    </>
  );
}
