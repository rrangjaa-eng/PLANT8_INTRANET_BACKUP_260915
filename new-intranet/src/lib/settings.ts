/**
 * 시스템 설정 읽기·저장. 값은 app_setting 표에 글자로 두고, 없는 키는 기본값을 쓴다.
 * 화면마다 읽으므로 몇 초 동안은 기억해 둔 값을 쓴다(저장하면 바로 지운다).
 */
import { exec, nowKst, rows, tx, type Db, pool } from "./db";
import type { Member } from "./roles";
import { audit } from "./audit";
import { encodeSetting, parseSettings, SECRET_KEYS, type Settings } from "./settingsRules";
import { TAX_MODE_LABEL } from "./taxFormula";

const TTL_MS = 5000;

declare global {
  // eslint-disable-next-line no-var
  var __plant8Settings: { at: number; value: Settings } | undefined;
}

async function readRaw(db: Db = pool()): Promise<Record<string, string>> {
  const list = await rows<{ k: string; v: string }>("SELECT k, v FROM app_setting", [], db);
  return Object.fromEntries(list.map((r) => [r.k, r.v]));
}

/** db: 트랜잭션 안에서 부를 때 그 연결을 넘긴다(연결을 하나 더 기다리다 연결 묶음이 바닥나지 않게. 검토 12-16) */
export async function getSettings(db?: Db): Promise<Settings> {
  const c = globalThis.__plant8Settings;
  if (c && Date.now() - c.at < TTL_MS) return c.value;
  const value = parseSettings(await readRaw(db));
  globalThis.__plant8Settings = { at: Date.now(), value };
  return value;
}

export const forgetSettings = () => {
  globalThis.__plant8Settings = undefined;
};

/** 바뀐 값만 저장하고 변경 기록(app_audit_log)을 남긴다. 돌려주는 값 = 실제로 바뀐 키 */
export async function saveSettings(patch: Partial<Settings>, actor: Pick<Member, "neo_id" | "neo_name">): Promise<string[]> {
  const raw = await readRaw();
  const now = nowKst();
  const changed: string[] = [];
  // 여러 칸을 한 번에 저장한다: 중간에 실패하면 하나도 바뀌지 않는다 (점검 B-15)
  await tx(async (c) => {
    for (const [k, val] of Object.entries(patch) as [keyof Settings, Settings[keyof Settings]][]) {
      if (val === undefined) continue;
      const next = encodeSetting(k, val);
      const prev = raw[k];
      // 한 번도 저장한 적 없는 키는 기본값과 같으면 건드리지 않는다
      // (저장한 적 없는 세금 구분은 예전 이름 목록에서 넘겨받은 지금 값과 견준다)
      if (prev === undefined ? next === encodeSetting(k, parseSettings(raw)[k]) : prev === next) continue;
      await exec(
        `INSERT INTO app_setting (k, v, updated_at, updated_by) VALUES (?, ?, ?, ?) AS new_row
         ON DUPLICATE KEY UPDATE v = new_row.v, updated_at = new_row.updated_at, updated_by = new_row.updated_by`,
        [k, next, now, actor.neo_id],
        c,
      );
      changed.push(k);
    }
  });
  forgetSettings();
  if (changed.length) {
    // 변경 기록: 바뀐 칸의 전후 값 (메일 비밀번호는 값 없이 바꿨다는 사실만)
    // 목록은 읽기 쉽게 쉼표로 잇는다
    const showOf = (k: keyof Settings, v: Settings[keyof Settings]) =>
      SECRET_KEYS.has(k) ? (v ? "(있음)" : "") : Array.isArray(v) ? v.map((x) => (typeof x === "string" ? x : x.mode === "none" ? `${x.name}(계산 없음)` : `${x.name}(${TAX_MODE_LABEL[x.mode]}: ${x.formula})`)).join(", ") : typeof v === "boolean" ? (v ? "켜기" : "끄기") : encodeSetting(k, v);
    const pick = (src: Settings) =>
      Object.fromEntries(changed.map((k) => [k, showOf(k as keyof Settings, src[k as keyof Settings])]));
    const beforeAll = parseSettings(raw);
    const afterAll = parseSettings(await readRaw());
    await audit(actor, { kind: "setting", action: "수정", title: "시스템 설정", before: pick(beforeAll), after: pick(afterAll), note: changed.includes("smtpPass") ? "메일 비밀번호를 바꿨습니다(값은 남기지 않음)." : undefined });
  }
  return changed;
}
