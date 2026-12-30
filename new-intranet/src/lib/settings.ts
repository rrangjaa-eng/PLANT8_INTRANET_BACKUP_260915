/**
 * 시스템 설정 읽기·저장. 값은 app_setting 표에 글자로 두고, 없는 키는 기본값을 쓴다.
 * 화면마다 읽으므로 몇 초 동안은 기억해 둔 값을 쓴다(저장하면 바로 지운다).
 */
import { holdActing } from "./actorRole";
import type { PoolConnection } from "mysql2/promise";
import { exec, nowKst, one, rows, tx, type Db, pool } from "./db";
import type { Member } from "./roles";
import { audit } from "./audit";
import { encodeSetting, NUMBER_DEFAULT_KEYS, parseSettings, SECRET_KEYS, sectionSnap, type Settings, type SettingsPatch } from "./settingsRules";
import { checkSeen } from "./fresh";
import { busyText, verOf } from "./ver";
import { FormError } from "./form";
import { TAX_MODE_LABEL } from "./taxFormula";
import { keyMarks, needsReseal, opensNow, seal, secretMark, unseal } from "./secretBox";
import { logError } from "./log";
import { holdSettingGate } from "./settingGate";
import { logoText } from "./logoRules";

const TTL_MS = 5000;

declare global {
  // eslint-disable-next-line no-var
  var __plant8Settings: { at: number; value: Settings } | undefined;
}

/** 표의 값 → 글자 값. 비밀 칸(SECRET_KEYS)은 암호를 풀어 돌려준다(풀지 못하면 없는 것으로) */
async function readRaw(db: Db = pool()): Promise<Record<string, string>> {
  const list = await rows<{ k: string; v: string }>("SELECT k, v FROM app_setting", [], db);
  return Object.fromEntries(
    list.map((r) => {
      if (!SECRET_KEYS.has(r.k)) return [r.k, r.v];
      const v = unseal(r.v);
      // 열쇠가 없는 곳(가져오기 작업)은 원래 못 읽는 것이라 알리지 않는다
      if (v === null && process.env.SESSION_SECRET) logError("settings", `${r.k} 암호를 해독하지 못함(SESSION_SECRET 을 deploy/rotate-secret.sh 없이 바꿨으면 설정 화면에서 다시 저장)`);
      return [r.k, v ?? ""];
    }),
  );
}

/** 표에 넣을 값: 비밀 칸은 암호로 */
const stored = (k: string, v: string) => (SECRET_KEYS.has(k) ? seal(v) : v);

/** 버린 열쇠 목록을 두는 칸(값은 secretBox.keyMarks 글자를 쉼표로). 화면에 보이는 설정이 아니다 */
const RETIRED = "_retiredKeys";
const retiredOf = (v: string | undefined) => (v ?? "").split(",").filter(Boolean);

/** 비밀 칸이 모두 지금 열쇠로 풀릴 때 서버가 켜지며 남기는 글. deploy/rotate-secret.sh 가 이 글을 보고 나서만 예전 열쇠를 뺀다(오류가 안 보이는 것만으로는 확인이 아니다) */
export const SECRETS_OK = "[settings] 비밀 칸 확인: 모두 지금 열쇠로 풀림";
/**
 * 규칙 전 평문으로 남은 비밀 칸, 그리고 열쇠를 바꾸는 중(SESSION_SECRET_PREV 있음)이면 예전 열쇠로 잠긴 칸을 지금 열쇠로 다시 잠근다.
 * 돌려주는 값: resealed = 바꾼 칸 수, locked = 그러고도 지금 열쇠로 풀리지 않는 칸.
 * 설정 저장과 같은 잠금 안에서 예전 열쇠를 「버린 열쇠」로 먼저 적는다. 버린 열쇠를 쥔 옛 서버의 비밀 칸 저장은 saveSettings 가 거절하므로,
 * 늦게 끝나는 옛 서버의 저장도 앞이면 여기서 다시 잠기고 뒤면 저장되지 않는다: locked 가 비었으면 예전 열쇠를 빼도 된다.
 * 웹 서버가 켤 때 부른다(instrumentation-node). 가져오기 작업에는 SESSION_SECRET 이 없어 부르지 않는다.
 */
export async function sealStoredSecrets(): Promise<{ resealed: number; locked: string[] }> {
  const keys = [...SECRET_KEYS];
  const r = await tx(async (c) => {
    const list = await rows<{ k: string; v: string }>(`SELECT k, v FROM app_setting WHERE k IN (?${", ?".repeat(keys.length)})`, [RETIRED, ...keys], c);
    const retired = retiredOf(list.find((x) => x.k === RETIRED)?.v);
    const mark = keyMarks();
    if (mark.old && !retired.includes(mark.old))
      await exec("INSERT INTO app_setting (k, v, updated_at, updated_by) VALUES (?, ?, ?, NULL) AS n ON DUPLICATE KEY UPDATE v = n.v, updated_at = n.updated_at",
        [RETIRED, [...retired, mark.old].slice(-20).join(","), nowKst()], c);
    // 버린 열쇠를 쥔 옛 서버가 뒤늦게 켜진 것이면 아무것도 다시 잠그지 않는다
    const usable = !mark.now || !retired.includes(mark.now);
    let resealed = 0;
    const locked: string[] = [];
    for (const x of list) {
      if (x.k === RETIRED) continue;
      const plain = usable && needsReseal(x.v) ? unseal(x.v) : null;
      if (plain !== null) {
        await exec("UPDATE app_setting SET v = ? WHERE k = ?", [seal(plain), x.k], c);
        resealed++;
      } else if (!opensNow(x.v)) locked.push(x.k);
    }
    return { resealed, locked };
  }, SETTINGS_LOCK, { readCommitted: true });
  if (r.resealed) forgetSettings();
  return r;
}

/** db: 트랜잭션 안에서 부를 때 그 연결을 넘긴다(연결을 하나 더 기다리다 연결 묶음이 바닥나지 않게) */
export async function getSettings(db?: Db): Promise<Settings> {
  const c = globalThis.__plant8Settings;
  if (c && Date.now() - c.at < TTL_MS) return c.value;
  const value = parseSettings(await readRaw(db));
  globalThis.__plant8Settings = { at: Date.now(), value };
  return value;
}

/** 기억해 둔 값 없이 지금 DB 값 (설정 화면: 지문을 만들 값이 몇 초 묵으면 남이 고친 것으로 잘못 보여 저장이 거듭 막힌다) */
export const readSettingsNow = async (): Promise<Settings> => parseSettings(await readRaw());

export const forgetSettings = () => {
  globalThis.__plant8Settings = undefined;
};

/**
 * 지문을 만들 묶음 값. 비밀 칸은 서버 열쇠로 뒤섞은 표시로 바꾼다: 예전엔 「(있음)」만 넣어, 두 관리자가 메일 비밀번호만 각각 바꾸면
 * 겹친 줄 모르고 나중 것이 덮었다(5차 검토 41). 표시로는 비밀번호를 알아낼 수 없다(secretBox.secretMark)
 */
const snapOf = (st: Settings, keys: readonly (keyof Settings)[]) =>
  Object.fromEntries(Object.entries(sectionSnap(st, keys)).map(([k, v]) => [k, SECRET_KEYS.has(k) ? secretMark(String(st[k as keyof Settings] ?? "")) : v]));
/** 설정 화면 묶음의 지문 (화면이 _ver 로 보내고, 저장이 잠근 뒤 다시 만들어 견준다) */
export const settingsVer = (st: Settings, keys: readonly (keyof Settings)[]) => verOf(snapOf(st, keys), [...keys]);

/** 설정 저장끼리 차례로 돌게 하는 잠금 이름 (설정은 키마다 한 줄이라, 없는 키까지 함께 잠그려고 이름 잠금을 쓴다) */
const SETTINGS_LOCK = { name: "plant8_settings", busy: () => new FormError(busyText("설정 저장")) };

/**
 * 바뀐 값만 저장하고 변경 기록(app_audit_log)을 남긴다. 돌려주는 값 = 실제로 바뀐 키.
 * 값이 DEFAULT(null)인 키는 저장된 값을 지워 기본값으로 돌린다(빈칸 = 기본값. -1 같은 표시값을 저장하지 않는다).
 * 잠그고 다시 확인: 설정 잠금을 잡은 뒤 지금 설정을 다시 읽어
 *   - seen 을 주면(설정 화면) 그 묶음 칸의 지문이 화면을 열 때와 같을 때만 저장하고, 묶음이 바꾸는 칸이 seen.keys 안인지 본다.
 *   - patch 를 함수로 주면 잠근 뒤 읽은 지금 설정으로 만든다(세금 구분 합치기·팀 이름 바꾸기처럼 지금 값에서 계산하는 저장).
 *     함수 안에서 다른 표를 읽거나 잠글 때는 받은 연결(c)을 쓴다: 다른 연결로 읽으면 이 저장이 잠근 뒤의 모습이 아니다.
 *   seen 이 null 인 것은 화면 없이 지금 값에서 계산하는 저장(팀 이름 바꾸기·시험)뿐이다.
 * also: 설정과 함께 바꿔야 하는 다른 표의 변경(팀 이름 바꾸기 등). 같은 트랜잭션에서 먼저 실행해, 하나라도 실패하면 아무것도 바뀌지 않는다.
 */
export async function saveSettings(
  patch: SettingsPatch | ((cur: Settings, c: Db) => SettingsPatch | Promise<SettingsPatch>),
  actor: Pick<Member, "neo_id" | "neo_name">,
  also: ((c: Db, cur: Settings, patch: SettingsPatch) => Promise<void>) | undefined,
  seen: { keys: readonly (keyof Settings)[]; ver: string; stale?: string } | null,
): Promise<string[]> {
  const now = nowKst();
  const changed: string[] = [];
  // 여러 칸을 한 번에 저장한다: 중간에 실패하면 하나도 바뀌지 않는다
  await tx(async (c) => {
    changed.length = 0; // 교착으로 tx 가 다시 하면 처음부터 다시 센다
    const raw = await readRaw(c);
    const cur = parseSettings(raw);
    if (seen) checkSeen(seen.ver, snapOf(cur, seen.keys), seen.keys, seen.stale);
    const p = typeof patch === "function" ? await patch(cur, c) : patch;
    const outside = seen ? Object.keys(p).filter((k) => !(seen.keys as readonly string[]).includes(k)) : [];
    if (outside.length) throw new Error(`설정 묶음 밖의 칸을 저장하려 함: ${outside.join(", ")}`);
    if (also) await also(c, cur, p);
    await holdActing(c); // 팀 목록 저장이 팀 목록 → 직원 차례로 잠그므로 그 뒤에 본다(db.tx 의 actorLater)
    for (const [k, val] of Object.entries(p) as [keyof Settings, Settings[keyof Settings] | null][]) {
      if (val === undefined) continue;
      if (val === null && NUMBER_DEFAULT_KEYS.has(k)) {
        if (raw[k] === undefined) continue;
        await exec("DELETE FROM app_setting WHERE k = ?", [k], c);
        changed.push(k);
        continue;
      }
      const next = encodeSetting(k, val as Settings[keyof Settings]);
      const prev = raw[k];
      // 한 번도 저장한 적 없는 키는 기본값과 같으면 건드리지 않는다
      // (저장한 적 없는 세금 구분은 예전 이름 목록에서 넘겨받은 지금 값과 견준다)
      if (prev === undefined ? next === encodeSetting(k, parseSettings(raw)[k]) : prev === next) continue;
      if (SECRET_KEYS.has(k) && next && retiredOf(raw[RETIRED]).includes(keyMarks().now ?? ""))
        throw new FormError("서버가 새 버전으로 바뀌는 중이라 메일 비밀번호를 저장하지 못했습니다. 아무것도 바뀌지 않았습니다. 몇 분 뒤 화면을 새로고침한 뒤 다시 저장해 주세요.");
      await exec(
        `INSERT INTO app_setting (k, v, updated_at, updated_by) VALUES (?, ?, ?, ?) AS new_row
         ON DUPLICATE KEY UPDATE v = new_row.v, updated_at = new_row.updated_at, updated_by = new_row.updated_by`,
        [k, stored(k, next), now, actor.neo_id],
        c,
      );
      changed.push(k);
    }
    if (!changed.length) return;
    // 변경 기록: 바뀐 칸의 전후 값 (메일 비밀번호는 값 없이 바꿨다는 사실만). 설정 저장과 같은 트랜잭션
    // 목록은 읽기 쉽게 쉼표로 잇는다
    // 지운 세금 구분은 목록 끝에 남으므로 「(지움)」을 붙인다. 예전엔 붙이지 않아 전후 글이 같아져, 지운 기록이 남지 않았다(5차 검토 79)
    const showOf = (k: keyof Settings, v: Settings[keyof Settings]) =>
      SECRET_KEYS.has(k) ? (v ? "(있음)" : "") : k === "logo" ? logoText(String(v)) : Array.isArray(v) ? v.map((x) => (typeof x === "string" ? x : `${x.name}(${x.mode === "none" ? "계산 없음" : `${TAX_MODE_LABEL[x.mode]}: ${x.formula}`})${x.off ? "(삭제함)" : ""}`)).join(", ") : typeof v === "boolean" ? (v ? "켜기" : "끄기") : encodeSetting(k, v);
    const pick = (src: Settings) =>
      Object.fromEntries(changed.map((k) => [k, showOf(k as keyof Settings, src[k as keyof Settings])]));
    const afterAll = parseSettings(await readRaw(c));
    await audit(actor, { kind: "setting", action: "수정", title: "시스템 설정", before: pick(cur), after: pick(afterAll), note: changed.includes("smtpPass") ? "메일 비밀번호를 바꿨습니다(값은 남기지 않음)." : undefined }, c);
  }, SETTINGS_LOCK, { readCommitted: true, actorLater: true });
  forgetSettings();
  return changed;
}

/**
 * 세금 구분의 문(settingGate)을 잡고 지금 값을 읽는다(트랜잭션 안에서). 페이먼트 저장은 SHARE, 계산을 바꾸는 설정 저장은 UPDATE 로 잡아 서로 끝나기를 기다린다:
 * 바꾸기 전 식으로 확인한 페이먼트가 바뀐 뒤에 저장되지 않고, 바꾸기 전 금액 적기(freezePayCalcs)가 저장 중인 페이먼트를 빠뜨리지 않는다.
 */
export async function lockTaxRules(c: Db, how: "SHARE" | "UPDATE"): Promise<Settings["taxRules"]> {
  await holdSettingGate(c, "taxGate", how === "SHARE" ? "함께" : "혼자");
  return parseSettings(await readRaw(c)).taxRules;
}

/** 설정에서 열고 닫는 메뉴. 새 메뉴를 더하면 여기 한 줄만 더한다 */
const MENUS = {
  reserve: { on: "reserveOn", gate: "reserveGate", lock: { name: "plant8_reserve", busy: () => new FormError(busyText("리저브 저장")) } },
  leave: { on: "leaveOn", gate: "leaveGate", lock: { name: "plant8_leave", busy: () => new FormError(busyText("연차 저장")) } },
} as const;
export type Menu = keyof typeof MENUS;

/**
 * 열고 닫는 메뉴의 쓰기 틀: 그 메뉴의 이름 잠금으로 쓰기끼리 차례로 돌게 하고(같은 PO별 리저브를 두 사람이 동시에 지정해도 잔액을 넘지 않고,
 * 같은 연차를 두 번 신청해도 남은 일수를 넘지 않게), 메뉴 열림의 문(settingGate)을 함께 잡고 지금 열려 있는지 알려 준다.
 * 메뉴 닫기(holdMenuSwitch)는 같은 문을 혼자 잡은 뒤 남은 것을 세므로, 쓰기와 닫기는 서로 끝나기를 기다린다.
 * first: 저장하는 사람 말고 직원 줄을 더 잡아야 하면 여기서 번호 차례로 함께 잡는다(eventExtra.holdPicked). 사람을 확인한 뒤에 잡으면 직원 저장과 서로 기다리다 막힌다.
 * 예전에는 설정 잠금을 함께 써서, 리저브 저장이 다른 설정 저장을 기다리다 설정 저장이 끝나지 않았다는 안내로 막혔다.
 */
export async function inMenuLock<T>(menu: Menu, fn: (c: PoolConnection, open: boolean) => Promise<T>, first?: (c: PoolConnection) => Promise<unknown> | undefined): Promise<T> {
  const { on, gate, lock } = MENUS[menu];
  return tx(async (c) => {
    await holdSettingGate(c, gate, "함께");
    await first?.(c);
    await holdActing(c);
    const r = await one<{ v: string }>("SELECT v FROM app_setting WHERE k = ?", [on], c);
    return fn(c, parseSettings(r ? { [on]: r.v } : {})[on]);
  }, lock, { readCommitted: true, actorLater: true });
}
/** 다른 저장의 트랜잭션에서 이 메뉴의 자료도 적을 때 tx 에 넘길 이름 잠금. 트랜잭션을 연 뒤에 잡으면 줄 잠금과 서로 기다리므로 여는 곳에 넘긴다 */
export const menuLock = (menu: Menu) => MENUS[menu].lock;
/** 다른 저장의 트랜잭션 안에서 이 메뉴의 자료도 적을 때: 메뉴 열림의 문을 함께 잡고 지금 열려 있는지 알려 준다. 이미 있는 줄을 보고 정하는 저장은 menuLock 도 잡아야 한다 */
export async function menuOpenIn(menu: Menu, c: Db): Promise<boolean> {
  const { on, gate } = MENUS[menu];
  await holdSettingGate(c, gate, "함께");
  const r = await one<{ v: string }>("SELECT v FROM app_setting WHERE k = ?", [on], c);
  return parseSettings(r ? { [on]: r.v } : {})[on];
}
/** 메뉴 닫기가 남은 것을 세기 전에 부른다(설정 저장 트랜잭션 안): 진행 중인 쓰기가 끝나기를 기다리고, 새 쓰기는 닫기가 끝날 때까지 기다리게 */
export const holdMenuSwitch = (menu: Menu, c: Db) => holdSettingGate(c, MENUS[menu].gate, "혼자");
