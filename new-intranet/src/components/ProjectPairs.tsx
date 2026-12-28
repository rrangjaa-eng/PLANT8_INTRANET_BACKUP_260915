"use client";
import { ClashNote } from "./ClashNote";
import { GoneOption } from "./GoneOption";
import { useKeptValue } from "./keepGroup";
import { sameClient, samePo, type ClientPick, type Po } from "@/lib/sameSaved";

/**
 * 프로젝트 양식에서 짝을 이루는 칸. 따로 합치면 두 사람 값이 섞여 아무도 정하지 않은 것이 저장된다(4차 검토 4):
 *  - PO 여부·번호: 번호는 「있음」일 때만 저장되므로, 한 사람이 「없음」으로 바꾸면 다른 사람이 고친 번호가 말없이 버려졌다.
 *  - 클라이언트·담당자: 담당자는 그 클라이언트의 사람이라, 한 사람이 클라이언트를 바꾸면 다른 사람이 적은 예전 클라이언트의 담당자가 붙었다.
 */
const own = (clash: unknown) => ({ "data-keep-own": "", "data-clash": clash ? "1" : undefined });
const sayPo = (v: Po) => (v.gbn === "Y" ? ["있음", v.no.trim()].filter(Boolean).join(" · ") : "없음");

export function PoFields(props: Po) {
  const { box, val, setVal, clash, take } = useKeptValue<Po>({ key: "po", now: { gbn: props.gbn, no: props.no }, same: samePo, tell: (v) => `PO 여부·번호: ${sayPo(v)}` });
  return (
    <>
      <input type="hidden" ref={box as React.Ref<HTMLInputElement>} />
      <label {...own(clash)}>PO 여부
        <select name="po_gbn" value={val.gbn} onChange={(e) => setVal({ ...val, gbn: e.target.value })}>
          <option value="N">없음</option>
          <option value="Y">있음</option>
        </select>
      </label>
      <label {...own(clash)}>PO 번호<input name="po_number" value={val.no} onChange={(e) => setVal({ ...val, no: e.target.value })} maxLength={45} placeholder="PO 여부가 「있음」일 때만 저장" /></label>
      {clash && <div className="wide"><ClashNote label="PO 여부·번호" other={sayPo(clash)} onTake={take} /></div>}
    </>
  );
}

export function ClientFields(props: ClientPick & { clients: { code: string; label: string }[]; /** 저장된 클라이언트가 목록에서 지워졌으면 그 이름 */ gone?: string }) {
  const say = (v: ClientPick) => [props.clients.find((c) => c.code === v.client)?.label ?? (v.client ? "고른 클라이언트" : "클라이언트 고르지 않음"), v.name.trim()].filter(Boolean).join(" · ");
  const { box, val, setVal, clash, take } = useKeptValue<ClientPick>({
    key: "client", now: { client: props.client, name: props.name }, same: sameClient, tell: (v) => `클라이언트·담당자: ${say(v)}`,
  });
  return (
    <>
      <input type="hidden" ref={box as React.Ref<HTMLInputElement>} />
      <label {...own(clash)}>클라이언트 *
        <select name="client" value={val.client} onChange={(e) => setVal({ ...val, client: e.target.value })} required>
          <option value="">선택</option>
          <GoneOption value={val.client} list={props.clients.map((c) => c.code)} name="고른 클라이언트" />
          {props.clients.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
        </select>
        {props.gone !== undefined && <small className="muted">저장된 클라이언트 「{props.gone}」가 목록에서 지워졌습니다. 다시 골라 주세요.</small>}
      </label>
      <label {...own(clash)}>클라이언트 담당자<input name="client_name" value={val.name} onChange={(e) => setVal({ ...val, name: e.target.value })} maxLength={45} /></label>
      {clash && <div className="wide"><ClashNote label="클라이언트·담당자" other={say(clash)} onTake={take} /></div>}
    </>
  );
}
