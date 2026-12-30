"use client";
import { useEffect, useRef, useState } from "react";
import { registerClient, type ClientItem as Item } from "@/app/(app)/clients/actions";
import { yes } from "@/lib/flags";
import { poOf, samePo, type Po } from "@/lib/po";
import { DATE_RANGE, showDate } from "@/lib/dates";
import { sameClient, sameDates, type ClientPick, type DatePair } from "@/lib/sameSaved";
import { AskDialog } from "./AskDialog";
import { ClashNote } from "./ClashNote";
import { DateInput } from "./DateInput";
import { GoneOption } from "./GoneOption";
import { useKeptValue } from "./keepGroup";
import { useAsk } from "./useAsk";
import { FieldName } from "./FieldName";

/**
 * 프로젝트 양식에서 짝을 이루는 칸. 따로 합치면 두 사람 값이 섞여 아무도 정하지 않은 것이 저장된다(4차 검토 4):
 *  - PO 여부·번호: 번호가 있으면 「있음」이라, 한 칸씩 되채우면 여부를 넣는 순간 번호가 지워지거나 다른 사람 번호에 내 여부가 붙었다.
 *  - 행사 시작·종료일: 한 사람은 시작일을, 다른 사람은 종료일을 바꾸면 아무도 정하지 않은 기간이나 거꾸로 된 기간이 됐다. 시간도 그 날짜의 시각이라 함께 다룬다.
 *  - 클라이언트·담당자: 담당자는 그 클라이언트의 사람이라, 한 사람이 클라이언트를 바꾸면 다른 사람이 적은 예전 클라이언트의 담당자가 붙었다.
 */
const own = (clash: unknown) => ({ "data-keep-own": "", "data-clash": clash ? "1" : undefined });
const sayPo = (v: Po) => (yes(v.po_gbn) ? ["있음", v.po_number.trim()].filter(Boolean).join(" · ") : "없음");

/**
 * PO 여부·PO 번호 두 칸. 번호를 적으면 여부가 저절로 「있음」이 되고(lib/po), 「없음」을 고르면 번호를 비운다.
 * 잘못 골랐을 때 다시 「있음」으로 바꾸면 비운 번호가 돌아온다. 번호를 직접 지웠으면 지운 것이므로 돌아오지 않는다.
 */
export function PoFields({ saved }: { saved: Po }) {
  const { box, val, setVal, clash, take } = useKeptValue<Po>({ key: "po", now: saved, same: samePo, tell: (v) => `PO 여부·번호: ${sayPo(v)}` });
  const last = useRef(saved.po_number);
  return (
    <>
      <input type="hidden" ref={box as React.Ref<HTMLInputElement>} />
      <label {...own(clash)}>PO 여부
        <select name="po_gbn" value={val.po_gbn} onChange={(e) => {
          if (e.target.value === "N") {
            if (val.po_number.trim()) last.current = val.po_number;
            setVal(poOf("N", ""));
          } else setVal(poOf("Y", val.po_number.trim() ? val.po_number : last.current));
        }}>
          <option value="N">없음</option>
          <option value="Y">있음</option>
        </select>
      </label>
      <label {...own(clash)}>PO 번호
        <input name="po_number" value={val.po_number} maxLength={45} placeholder="입력하면 PO 여부가 「있음」"
          onChange={(e) => {
            last.current = e.target.value;
            setVal({ po_gbn: poOf(val.po_gbn, e.target.value).po_gbn, po_number: e.target.value });
          }} />
      </label>
      {clash && <div className="wide"><ClashNote box={box} label="PO 여부·번호" other={sayPo(clash)} onTake={take} /></div>}
    </>
  );
}

const sayDates = (v: DatePair) => [[v.start && showDate(v.start), v.startTime], [v.end && showDate(v.end), v.endTime]].map((x) => x.filter(Boolean).join(" ")).filter(Boolean).join(" ~ ") || "없음";

/** 행사 시작·종료일과 시간 네 칸. odd: 날짜로 읽을 수 없는 옛 행사일(비워 두면 그 값을 그대로 둔다) */
export function EventDates({ start, end, startTime = "", endTime = "", odd }: DatePair & { odd?: string }) {
  const { box, val, setVal, clash, take } = useKeptValue<DatePair>({ key: "dates", now: { start, end, startTime, endTime }, same: sameDates, tell: (v) => `행사일: ${sayDates(v)}` });
  return (
    <>
      <input type="hidden" ref={box as React.Ref<HTMLInputElement>} />
      <label {...own(clash)}><FieldName req={odd === undefined}>행사 시작일</FieldName>
        <DateInput name="start_date" value={val.start} onChange={(e) => setVal({ ...val, start: e.target.value })} required={odd === undefined} {...DATE_RANGE} />
        {odd !== undefined && <small className="muted">저장된 행사일: {odd ? `「${odd}」` : "없음"}. 날짜를 선택하면 바뀌고, 비워 두면 그대로 둡니다.</small>}
      </label>
      <label {...own(clash)}><FieldName opt>시작 시간</FieldName><input type="time" name="start_time" value={val.startTime ?? ""} onChange={(e) => setVal({ ...val, startTime: e.target.value })} /></label>
      <label {...own(clash)}>행사 종료일<DateInput name="end_date" value={val.end} onChange={(e) => setVal({ ...val, end: e.target.value })} {...DATE_RANGE} /></label>
      <label {...own(clash)}><FieldName opt>종료 시간</FieldName><input type="time" name="end_time" value={val.endTime ?? ""} onChange={(e) => setVal({ ...val, endTime: e.target.value })} /></label>
      {clash && <div className="wide"><ClashNote box={box} label="행사일" other={sayDates(clash)} onTake={take} /></div>}
    </>
  );
}

/**
 * 클라이언트·담당자. 목록에 없는 클라이언트는 「새로 등록」으로 이 화면에서 등록하고 바로 고른다(적던 내용은 그대로).
 * gone: 저장된 클라이언트가 목록에서 지워졌으면 그 이름.
 * locked: 고칠 수 없는 화면. 눌러 볼 수 없는 칸은 긴 이름을 끝까지 볼 길이 없으므로 이름을 글로 보인다
 */
export function ClientFields(props: ClientPick & { clients: Item[]; gone?: string; locked?: boolean }) {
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
  const full = nameOf(val.client);
  return (
    <>
      <input type="hidden" ref={box as React.Ref<HTMLInputElement>} />
      {props.locked ? <div className="field-view"><span>클라이언트</span><b>{props.gone || full || "없음"}</b></div> : (
        <label {...own(clash)}><FieldName req>클라이언트</FieldName>
          <span className="pick-add">
            <select ref={sel} name="client" value={val.client} required aria-label="클라이언트" title={full || undefined} onChange={(e) => { setSaid(""); setVal({ ...val, client: e.target.value }); }}>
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
      <label {...own(clash)}>클라이언트 담당자<input name="client_name" value={val.name} onChange={(e) => setVal({ ...val, name: e.target.value })} maxLength={45} /></label>
      {clash && <div className="wide"><ClashNote box={box} label="클라이언트·담당자" other={say(clash)} onTake={take} /></div>}
      {ask.open && (
        <AskDialog title="클라이언트 등록" busy={ask.busy} error={ask.error} onClose={ask.close}
          actions={<button type="button" className="btn primary" disabled={ask.busy || !name.trim() || !code.trim()} data-wait={ask.busy ? "등록 중" : undefined} onClick={() => ask.send({ partner_name: name, partner_id: code })}>등록</button>}>
          <div className="ask-fields">
            <label><FieldName req>클라이언트명</FieldName><input value={name} onChange={(e) => setName(e.target.value)} maxLength={45} autoFocus /></label>
            <label><FieldName req>코드</FieldName><input value={code} onChange={(e) => setCode(e.target.value)} maxLength={45} /></label>
          </div>
        </AskDialog>
      )}
    </>
  );
}
