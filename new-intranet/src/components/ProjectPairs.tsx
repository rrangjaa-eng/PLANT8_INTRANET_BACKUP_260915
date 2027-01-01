"use client";
import { useEffect, useRef, useState } from "react";
import { registerClient, type ClientItem as Item } from "@/app/(app)/clients/actions";
import { yes } from "@/lib/flags";
import { PO_ASK, PO_ONE_MAX, poJoin, poList, poOf, samePo, type Po } from "@/lib/po";
import { DATE_RANGE, endFrom, parseYmd, showDate } from "@/lib/dates";
import { clientCodeOwner, clientCodeProblem } from "@/lib/oddValues";
import { endBy, followEnd, overnightEnd, type EndBy } from "@/lib/eventTime";
import { sameClient, sameDates, type ClientPick, type DatePair } from "@/lib/sameSaved";
import { CLIENT_SET, REFILLED } from "./ActionForm";
import { AskDialog } from "./AskDialog";
import { ClashNote } from "./ClashNote";
import { DateInput } from "./DateInput";
import { GoneOption } from "./GoneOption";
import { listen } from "./formDom";
import { useKeptValue } from "./keepGroup";
import { useAsk } from "./useAsk";
import { FieldName } from "./FieldName";

/**
 * 프로젝트 양식에서 짝을 이루는 칸. 따로 합치면 두 사람 값이 섞여 아무도 정하지 않은 것이 저장된다(4차 검토 4):
 *  - PO 번호·「없음」: 한 칸씩 되채우면 「없음」을 넣는 순간 번호가 지워지거나 다른 사람 번호에 내 「없음」이 붙었다.
 *  - 행사 시작·종료일: 한 사람은 시작일을, 다른 사람은 종료일을 바꾸면 아무도 정하지 않은 기간이나 거꾸로 된 기간이 됐다. 시간도 그 날짜의 시각이라 함께 다룬다.
 *  - 클라이언트·담당자: 담당자는 그 클라이언트의 사람이라, 한 사람이 클라이언트를 바꾸면 다른 사람이 적은 예전 클라이언트의 담당자가 붙었다.
 */
const own = (clash: unknown) => ({ "data-keep-own": "", "data-clash": clash ? "1" : undefined });
const sayPo = (v: Po) => (yes(v.po_gbn) ? poJoin(poList(v.po_number)) || "입력 안 함" : "없음");

/**
 * PO 번호(필수, 여러 개)와 「없음」. 번호는 하나씩 칸에 적고, 번호가 없는 프로젝트만 「없음」에 체크한다(사용자 결정 2026-12-31).
 * 쥐는 값은 저장되는 글 그대로 쉼표로 이은 하나라, 쉼표로 이은 번호를 붙여 넣으면 칸이 나뉜다(lib/po).
 * 「없음」을 잘못 체크했다 풀면 비운 번호가 돌아온다. 번호를 직접 지웠으면 지운 것이므로 돌아오지 않는다.
 */
export function PoFields({ saved, keep }: { saved: Po; /** 「없음」으로 바꿀 수 없음(repo/projects.poNoneShut) */ keep?: boolean }) {
  const load = (v: Po): Po => ({ ...v, po_number: poList(v.po_number).join(",") });
  const { box, val, setVal, clash, take } = useKeptValue<Po>({ key: "po", now: saved, same: samePo, load, tell: (v) => `PO 번호: ${sayPo(v)}` });
  const last = useRef(load(saved).po_number);
  const none = !yes(val.po_gbn), nos = none ? [""] : val.po_number.split(","), empty = !poList(val.po_number).length;
  const put = (list: string[]) => {
    setVal({ ...PO_ASK, po_number: list.join(",") });
  };
  /** 칸이 늘거나 준 뒤 커서를 둘 자리. 새 칸은 다시 그려진 다음에 생긴다 */
  const go = useRef<number | null>(null);
  const focus = (i: number) => { go.current = i; };
  useEffect(() => {
    if (go.current === null) return;
    const at = box.current?.parentElement?.querySelectorAll<HTMLInputElement>("input[name=po_number]");
    at?.[Math.min(go.current, at.length - 1)]?.focus();
    go.current = null;
  }, [nos.length, box]);
  return (
    <div className="po-pick span2" role="group" aria-label="PO 번호" {...own(clash)}>
      <input type="hidden" ref={box as React.Ref<HTMLInputElement>} />
      <div className="po-head">
        <FieldName req>PO 번호</FieldName>
        <label className="inline"><input type="checkbox" name="po_gbn" value="N" checked={none} disabled={keep && !none} onChange={(e) => {
          if (e.target.checked) last.current = val.po_number;
          setVal(e.target.checked ? poOf("N", "") : { ...PO_ASK, po_number: last.current });
        }} />없음</label>
      </div>
      <div className="po-nos">
        {nos.map((n, i) => (
          <span key={i}>
            <input name="po_number" aria-label={`PO 번호 ${i + 1}`} value={n} maxLength={PO_ONE_MAX} disabled={none} required={!none && empty && i === 0}
              onPaste={(e) => { /* 여러 번호를 한 번에 붙여 넣으면 한 칸의 글자 수에 잘리지 않게 직접 나눈다 */
                const t = e.clipboardData.getData("text");
                if (!/[,\n\t]/.test(t.trim())) return;
                e.preventDefault();
                const { selectionStart: from, selectionEnd: to } = e.currentTarget; // 선택한 글자는 붙여 넣은 번호로 바뀐다. 선택이 없으면 있던 번호를 쪼개지 않고 그 뒤에 넣는다
                const cut = from !== null && to !== null && from < to;
                put([...nos.slice(0, i), ...[cut ? n.slice(0, from) : n, ...poList(t.replace(/[\n\t]+/g, ",")), cut ? n.slice(to) : ""].filter((x) => x.trim()), ...nos.slice(i + 1)]);
              }}
              onChange={(e) => { put(nos.map((x, k) => (k === i ? e.target.value : x))); if (e.target.value.includes(",")) focus(i + 1); /* 쉼표를 적으면 다음 칸으로 */ }} />
            {nos.length > 1 && <button type="button" aria-label={`PO 번호 ${i + 1} 제외`} title="제외" onClick={() => { put(nos.filter((_, k) => k !== i)); focus(i); }}>×</button>}
          </span>
        ))}
        <button type="button" className="btn small" disabled={none || !nos[nos.length - 1].trim()} onClick={() => { put([...nos, ""]); focus(nos.length); }}>번호 추가</button>
      </div>
      {clash && <ClashNote box={box} label="PO 번호" other={sayPo(clash)} onTake={() => { if (!none) last.current = val.po_number; take(); }} />}
    </div>
  );
}

const sayDates = (v: DatePair) => [[v.start && showDate(v.start), v.startTime], [v.end && showDate(v.end), v.endTime]].map((x) => x.filter(Boolean).join(" ")).filter(Boolean).join(" ~ ") || "없음";

/**
 * 값과, 종료일을 누가 정했는지(eventTime.EndBy)·어느 시작일에 맞춰 정했는지(at: 마지막으로 올바르던 시작일).
 * 값에 함께 두어 저장이 거절돼 되채워도 이어지고, 다른 사람 값을 받으면 함께 지워져 그 값으로 다시 정한다. by 가 없으면 아직 고치지 않은 저장된 값이다
 */
type Dates = DatePair & { by?: EndBy; at?: string };
const nightOf = (v: DatePair) => overnightEnd(v.start, v.startTime ?? "", v.endTime ?? "");
/** 시작일·시간을 o 에서 v 로 바꾼 뒤의 묶음. off: 시간을 쓰지 않는 종류(휴일). 시작일을 지웠다 같은 날짜로 넣은 것은 옮긴 것이 아니다 */
const follow = (o: Dates, v: Dates, off: boolean): Dates => {
  const was = o.at ?? o.start, at = parseYmd(v.start) ? v.start : was;
  return { ...v, at, ...followEnd(v.end, v.by ?? endBy(o.end, nightOf(o)), off ? "" : nightOf(v), at !== was) };
};
/**
 * 시작·종료일과 시간 네 칸: 프로젝트의 행사일과 캘린더 일정 창(cal)이 같은 부품을 쓴다. 밤을 넘기면 종료일을 다음 날로 채워 보인다(eventTime.followEnd).
 * 캘린더만 칸을 따로 두고 밖에서 고쳐 쓰다, 되채울 때 종료일이 당겨지고 「그 값으로」 받은 날짜를 이 화면이 채운 것으로 알았다(2027-01-01 재확인).
 * odd: 날짜로 읽을 수 없는 옛 행사일(비워 두면 그 값을 그대로 둔다). cal: 종류가 휴일이면 시간을 쓰지 않는다(no-off 로 숨기고, 서버도 받지 않는다)
 */
export function EventDates({ start, end, startTime = "", endTime = "", odd, cal, numbered }: DatePair & { odd?: string; cal?: boolean; /** 새 등록: 이 날짜의 해로 번호가 정해진다는 것을 보인다 */ numbered?: boolean }) {
  const what = cal ? "일정" : "행사일";
  const { box, val, setVal, clash, take } = useKeptValue<Dates>({ key: "dates", now: { start, end, startTime, endTime }, same: sameDates, tell: (v) => `${what}: ${sayDates(v)}` });
  const form = () => (box.current as HTMLInputElement | null)?.form;
  // 종류는 고르는 동그라미 여럿이거나 숨은 칸 하나다: 둘 다 value 로 읽힌다
  const off = () => !!cal && (form()?.elements.namedItem("kind") as HTMLInputElement | null)?.value === "휴일";
  const put = (v: Dates) => setVal(follow(val, v, off()));
  /** 지금 값과 지금 종류에 맞춘다. 고친 것이 없거나 이미 맞으면 아무것도 하지 않는다(적던 것으로 세지 않게) */
  const settle = () => {
    const next = val.by ? follow(val, val, off()) : val;
    if (next.end !== val.end) setVal(next);
  };
  // 종류는 이 부품 밖의 칸이라, 사람이 고르는 것(change) 말고 되채우기·「그 값으로」(REFILLED)로도 바뀐다.
  // 무엇이 언제 바뀌었는지 좇지 않고, 알림이 오면 함께 바뀐 네 칸까지 다시 그려진 뒤에 지금 값으로 맞춘다: 그 자리에서 맞추면 방금 고친 날짜를 옛 값으로 덮었다
  const [told, setTold] = useState(0), fit = useRef(settle);
  useEffect(() => { fit.current = settle; }, [val, setVal, cal]);
  useEffect(() => { if (told) fit.current(); }, [told]);
  useEffect(() => {
    const at = cal && form(), again = () => setTold((n) => n + 1);
    // 종료일을 지우는 동안에도 change 가 온다: 종류 칸 것만 본다
    return at ? listen([[at, "change", (e: Event) => { if ((e.target as HTMLInputElement | null)?.name === "kind") again(); }], [window, REFILLED, again]]) : undefined;
  }, [cal]);
  const hide = cal ? "no-off" : undefined;
  const last = <label key="end" {...own(clash)}>{cal ? <FieldName opt>종료일</FieldName> : "행사 종료일"}
    {/* 직접 입력한 날짜는 이 화면이 채운 것이 아니다. 지우는 동안에는 채우지 않고 칸을 떠날 때 본다 */}
    <DateInput name="end_date" value={val.end} onChange={(e) => setVal({ ...val, end: e.target.value, by: e.target.value ? "typed" : "mine" })} onBlur={() => { if (!val.end) settle(); }} {...(cal ? DATE_RANGE : endFrom(val.start))} /></label>;
  const from = <label key="from" className={hide} {...own(clash)}><FieldName opt>시작 시간</FieldName><input type="time" name="start_time" value={val.startTime ?? ""} onChange={(e) => put({ ...val, startTime: e.target.value })} /></label>;
  return (
    <>
      <input type="hidden" ref={box as React.Ref<HTMLInputElement>} />
      <label {...own(clash)}><FieldName req={odd === undefined}>{cal ? "시작일" : "행사 시작일"}</FieldName>
        <DateInput name="start_date" value={val.start} onChange={(e) => put({ ...val, start: e.target.value })} required={odd === undefined} {...DATE_RANGE} />
        {odd !== undefined && <small className="muted">저장된 행사일: {odd ? `「${odd}」` : "없음"}. 날짜를 선택하면 바뀌고, 비워 두면 그대로 둡니다.</small>}
        {numbered && parseYmd(val.start) && <small className="muted">프로젝트 번호: {parseYmd(val.start)!.y}년 (등록 뒤 변경 불가)</small>}
      </label>
      {cal ? [last, from] : [from, last]}
      <label className={hide} {...own(clash)}><FieldName opt>종료 시간</FieldName><input type="time" name="end_time" value={val.endTime ?? ""} onChange={(e) => put({ ...val, endTime: e.target.value })} /></label>
      {clash && <div className="wide w"><ClashNote box={box} label={what} other={sayDates(clash)} onTake={take} /></div>}
    </>
  );
}

/** 고른 클라이언트의 지난 담당자·장소 추천 목록(GET /partners/names?client=). 못 받으면 목록 없이 직접 적는다 */
function ClientPast({ client }: { client: string }) {
  const [past, setPast] = useState<{ staff: string[]; places: string[] }>({ staff: [], places: [] });
  useEffect(() => {
    setPast({ staff: [], places: [] });
    if (!client) return;
    const ctl = new AbortController();
    fetch(`/partners/names?client=${encodeURIComponent(client)}`, { signal: ctl.signal })
      .then((r) => (r.ok && r.headers.get("content-type")?.includes("json") ? r.json() : null))
      .then((got) => { if (got && !ctl.signal.aborted) setPast(got); })
      .catch(() => {});
    return () => ctl.abort();
  }, [client]);
  return <>
    <datalist id="client-staff">{past.staff.map((n) => <option key={n} value={n} />)}</datalist>
    <datalist id="client-places">{past.places.map((n) => <option key={n} value={n} />)}</datalist>
  </>;
}

/**
 * 클라이언트·담당자. 목록에 없는 클라이언트는 「새로 등록」으로 이 화면에서 등록하고 바로 고른다(적던 내용은 그대로).
 * gone: 저장된 클라이언트가 목록에서 지워졌으면 그 이름.
 * fresh: 새 등록이면 첫 칸인 여기서 시작한다. 고른 클라이언트의 지난 담당자·장소는 추천 목록으로만 보인다(장소 칸은 ProjectForm 이 client-places 로 가리킨다): 저절로 채우면 지난 담당자가 말없이 저장된다.
 * locked: 고칠 수 없는 화면. 눌러 볼 수 없는 칸은 긴 이름을 끝까지 볼 길이 없으므로 이름을 글로 보인다
 */
export function ClientFields(props: ClientPick & { clients: Item[]; gone?: string; locked?: boolean; fresh?: boolean }) {
  const [added, setAdded] = useState<Item[]>([]);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [said, setSaid] = useState("");
  const sel = useRef<HTMLSelectElement>(null);
  const list = [...added.filter((a) => !props.clients.some((c) => c.code === a.code)), ...props.clients];
  const nameOf = (c: string) => list.find((x) => x.code === c)?.name;
  const say = (v: ClientPick) => [nameOf(v.client) ?? (v.client ? "선택한 클라이언트" : "클라이언트 미선택"), v.name.trim()].filter(Boolean).join(" · ");
  const { box, val, setVal, clash, take } = useKeptValue<ClientPick>({
    key: "client", now: { client: props.client, name: props.name }, same: sameClient, tell: (v) => `클라이언트·담당자: ${say(v)}`,
  });
  const add = (items: Item[]) => setAdded((l) => [...items.filter((x) => !l.some((a) => a.code === x.code)), ...l]);
  const ask = useAsk("add-client", registerClient, (r) => {
    const it = r.pick ?? { code: code.trim(), name: name.trim() };
    add([it]);
    setVal((o) => ({ ...o, client: it.code }));
    setSaid(`「${it.name}」 ${r.msg} 이 프로젝트의 클라이언트로 선택해 두었습니다. 프로젝트는 아직 저장 전입니다.`);
  }, (r) => add(r.taken ?? []));
  useEffect(() => { if (said) sel.current?.focus(); }, [said]);
  useEffect(() => { sel.current?.form?.dispatchEvent(new Event(CLIENT_SET)); }, [val.client]);
  const full = nameOf(val.client);
  const codeUsed = clientCodeOwner(code, list), codeBad = !code.trim() ? "" : codeUsed ? `이미 사용 중인 코드입니다: ${codeUsed.name}` : clientCodeProblem(code);
  return (
    <>
      <input type="hidden" ref={box as React.Ref<HTMLInputElement>} />
      {props.locked ? <div className="field-view"><span>클라이언트</span><b>{props.gone || full || "없음"}</b></div> : (
        <label {...own(clash)}><FieldName req>클라이언트</FieldName>
          <span className="pick-add">
            <select ref={sel} name="client" value={val.client} required aria-label="클라이언트" title={full || undefined} autoFocus={props.fresh} onChange={(e) => { setSaid(""); setVal({ ...val, client: e.target.value }); }}>
              <option value="">선택</option>
              <GoneOption value={val.client} list={list.map((c) => c.code)} name="선택한 클라이언트" />
              {list.map((c, i) => <option key={`${i}-${c.code}`} value={c.code}>{c.name}</option>)}
            </select>
            <button type="button" className="btn small" onClick={() => { const was = ask.show(); setName(was?.partner_name ?? ""); setCode(was?.partner_id ?? ""); }}>새로 등록</button>
          </span>
          {said && <small className="muted" role="status">{said}</small>}
          {props.gone !== undefined && <small className="muted">저장된 클라이언트 「{props.gone}」가 목록에서 삭제되었습니다. 다시 선택해 주세요.</small>}
        </label>
      )}
      <label {...own(clash)}>클라이언트 담당자<input name="client_name" data-list="client-staff" value={val.name} onChange={(e) => setVal({ ...val, name: e.target.value })} maxLength={45} /></label>
      {!props.locked && <ClientPast client={val.client} />}
      {clash && <div className="wide"><ClashNote box={box} label="클라이언트·담당자" other={say(clash)} onTake={take} /></div>}
      {ask.open && (
        <AskDialog title="클라이언트 등록" busy={ask.busy} error={ask.error} onClose={ask.close}
          actions={<button type="button" className="btn primary" disabled={ask.busy || !name.trim() || !code.trim() || !!codeBad} data-wait={ask.busy ? "등록 중" : undefined} onClick={() => ask.send({ partner_name: name, partner_id: code })}>등록</button>}>
          <div className="ask-fields">
            <label><FieldName req>클라이언트명</FieldName><input value={name} onChange={(e) => setName(e.target.value)} maxLength={45} autoFocus /></label>
            <label><FieldName req>코드</FieldName><input value={code} onChange={(e) => setCode(e.target.value)} maxLength={45} aria-invalid={!!codeBad || undefined} className={codeBad ? "bad" : undefined} />{codeBad && <small className="error" role="status">{codeBad}</small>}</label>
          </div>
        </AskDialog>
      )}
    </>
  );
}
