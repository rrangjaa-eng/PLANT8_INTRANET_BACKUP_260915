"use server";
import { kstTodayIso, parseYmd, YEAR_MAX, YEAR_MIN } from "@/lib/dates";
import { redirect } from "next/navigation";
import { holdActing } from "@/lib/actorRole";
import { requireAdminTeam } from "@/lib/session";
import { askOdd, askTaxRules } from "@/lib/oddValues";
import { FormError, intOf, str, text, withMsg } from "@/lib/form";
import { run } from "@/lib/action";
import { getSettings, holdMenuSwitch, lockTaxRules, saveSettings } from "@/lib/settings";
import { allSubteamsOf, checkTeams, isMailPort, linesOf, MAIL_PORTS, SECTION_KEYS, SECTION_NAME, TEAM_RENAME_WAIT, type Settings, type SettingsPatch, type SettingsSection } from "@/lib/settingsRules";
import { checkTaxRules, mergeTaxRules, taxCalcChanged, taxInputsOf } from "@/lib/taxFormula";
import { checkReasons } from "@/lib/reasons";
import { memberCountBySubteam, renameSubteam } from "@/lib/repo/members";
import { holdTeams } from "@/lib/repo/teamGate";
import { nameKey, sameName } from "@/lib/roles";
import { audit } from "@/lib/audit";
import { cutoverDone } from "@/lib/cutover";
import { josa } from "@/lib/josa";
import { freezePayCalcs, paymentTaxNames } from "@/lib/repo/payments";
import type { Db } from "@/lib/db";
import { sendTestMail, smtpConfig } from "@/lib/mail";
import { closeBlock } from "@/lib/reserveRules";
import { ledgerTotals } from "@/lib/repo/reserve";
import { leaveCloseBlock, openedBefore, startCounting } from "@/lib/repo/leave";
import { logoFrom, storeLogo } from "@/lib/repo/logo";
import { STALE_LOGO } from "@/lib/ver";

const SECTIONS = Object.keys(SECTION_KEYS) as SettingsSection[];
type Section = SettingsSection;
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

const to = (sec: string, msg: string, kind: "msg" | "error" = "msg") => `${withMsg("/settings", msg, kind)}&sec=${sec}`;

/** 입력 오류는 그 묶음 자리에서 보여 준다 (긴 화면 맨 위로 올라가 찾지 않게) */
async function inSection<T>(sec: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof FormError) redirect(to(sec, e.message, "error"));
    throw e;
  }
}

/** 숫자 칸의 글자 전부. 앞부분만 잘라 읽으면 「00000000012」가 1로 저장된다: 길면 자르지 않고 intOf 가 알린다 */
const digits = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
/** 한 줄에 하나씩 적는 목록. 길면 자르지 않고 알린다: 예전엔 2,000~3,000자 뒤가 말없이 빠지거나 마지막 줄이 중간까지만 저장됐다 */
const listOf = (fd: FormData, k: string, label: string) => linesOf(text(fd, k, 5000, label));

/** 빈칸이면 null(자동), 아니면 범위 안의 해 */
function yearOf(fd: FormData, k: string, label: string): number | null {
  const v = digits(fd, k);
  if (!v) return null;
  return intOf(v, label, { min: YEAR_MIN, max: YEAR_MAX });
}

/** 빈칸이면 null(기본값으로 돌림), 아니면 범위 안의 수 */
function intOrDefault(fd: FormData, k: string, label: string, min: number, max: number): number | null {
  const v = digits(fd, k);
  return v ? intOf(v, label, { min, max }) : null;
}

/** 목록에서 빼는 팀에 직원이 없어야 한다. 팀 목록을 잠근 뒤 센다: 세고 나서 저장하기 전에 다른 관리팀이 그 팀에 직원을 넣으면 없는 팀의 직원이 남았다 */
async function assertTeamsEmpty(c: Db, was: string[], teams: string[]) {
  await holdTeams(c);
  const counts = await memberCountBySubteam(c);
  const gone = was.filter((t) => !teams.some((x) => sameName(x, t)) && (counts.get(nameKey(t)) ?? 0) > 0);
  if (gone.length)
    throw new FormError(`「${gone.join("」, 「")}」에는 아직 직원(또는 그 팀 팀장 역할인 직원)이 있어 제외할 수 없습니다. 「직원 현황」에서 먼저 다른 팀으로 옮겨 주세요.`);
}

async function readSection(sec: Section, fd: FormData, cur: Settings, logo: { key: string } | null): Promise<SettingsPatch> {
  switch (sec) {
    case "notice": {
      const notice = text(fd, "notice", 300, "공지");
      const noticeUntil = digits(fd, "noticeUntil");
      if (noticeUntil && !parseYmd(noticeUntil)) throw new FormError("공지 종료일을 확인해 주세요.");
      if (notice && noticeUntil && noticeUntil < kstTodayIso()) throw new FormError("공지 종료일이 지난 날입니다. 오늘이나 그 뒤 날짜로 입력해 주세요.");
      return { notice, noticeUntil: notice ? noticeUntil : "" };
    }
    case "years": {
      const yearFrom = yearOf(fd, "yearFrom", "첫 해");
      const yearTo = yearOf(fd, "yearTo", "마지막 해");
      if (yearFrom && yearTo && yearFrom > yearTo) throw new FormError("첫 해가 마지막 해보다 늦습니다.");
      return { yearFrom, yearTo };
    }
    case "teams": {
      const teams = listOf(fd, "teams", "팀 목록");
      const bad = checkTeams(teams);
      if (bad) throw new FormError(bad);
      return { teams }; // 빼는 팀에 직원이 남아 있는지는 팀 목록을 잠근 뒤 센다(assertTeamsEmpty)
    }
    case "payment": {
      const raw = text(fd, "taxRules", 20000, "세금 구분");
      let inputs = null;
      try {
        inputs = taxInputsOf(JSON.parse(raw));
      } catch {
        /* 아래에서 안내 */
      }
      if (!inputs) throw new FormError("세금 구분을 읽지 못했습니다. 화면을 새로고침한 뒤 다시 입력해 주세요.");
      // 이름이 바뀐 구분·지운 구분은 서버가 번호로 알아낸다 (화면이 보낸 「예전 이름」을 믿지 않는다)
      const taxRules = mergeTaxRules(cur.taxRules, inputs);
      const bad = checkTaxRules(taxRules);
      if (bad) throw new FormError(bad);
      askOdd(fd, askTaxRules(taxRules, cur.taxRules));
      const payDateReasons = listOf(fd, "payDateReasons", "지급희망일 사유");
      const rejectReasons = listOf(fd, "rejectReasons", "페이먼트 반려 사유");
      // 칸이 없는 화면(배포 전에 열어 둔 것)에서 저장하면 그 목록은 그대로 둔다: 빈 목록으로 읽으면 사유가 모두 지워진다
      const projectRejectReasons = fd.has("projectRejectReasons") ? listOf(fd, "projectRejectReasons", "프로젝트 반려 사유") : cur.projectRejectReasons;
      const poReasons = fd.has("poReasons") ? listOf(fd, "poReasons", "PO 없음 사유") : cur.poReasons;
      const badReason = checkReasons(payDateReasons, "지급희망일 사유") || checkReasons(rejectReasons, "페이먼트 반려 사유")
        || checkReasons(projectRejectReasons, "프로젝트 반려 사유") || checkReasons(poReasons, "PO 없음 사유");
      if (badReason) throw new FormError(badReason);
      return { taxRules, payDateReasons, rejectReasons, projectRejectReasons, poReasons };
    }
    case "mail": {
      const smtpHost = text(fd, "smtpHost", 200, "메일 서버 주소");
      if (smtpHost && !/^[A-Za-z0-9.-]+$/.test(smtpHost)) throw new FormError("메일 서버 주소는 smtp.gmail.com 처럼 영문·숫자·점만 입력해 주세요. (https:// 나 포트 번호는 제외하고)");
      const smtpPort = intOf(digits(fd, "smtpPort") || "587", "포트", { min: 1, max: 65535 });
      if (!isMailPort(smtpPort)) throw new FormError(`포트는 ${MAIL_PORTS.join("·")} 가운데 하나를 선택해 주세요.`);
      const smtpUser = text(fd, "smtpUser", 200, "메일 계정");
      const mailFrom = text(fd, "mailFrom", 200, "발신 주소");
      if (mailFrom && !EMAIL.test(mailFrom)) throw new FormError("발신 주소는 메일 주소 하나로 입력해 주세요. (예: intranet@plant8.co.kr)");
      const mailPrefix = text(fd, "mailPrefix", 50, "제목 머리말");
      const siteUrl = text(fd, "siteUrl", 200, "인트라넷 주소").replace(/\/+$/, "");
      if (siteUrl && !/^https?:\/\/[^\s/]+(\/[^\s]*)?$/.test(siteUrl)) throw new FormError("인트라넷 주소는 https:// 로 시작하는 주소로 입력해 주세요.");
      const pass = String(fd.get("pass") ?? "");
      if (pass.length > 200) throw new FormError("메일 비밀번호가 너무 깁니다.");
      const clear = fd.get("passClear") === "Y";
      return {
        mailOn: str(fd, "mailOn") !== "N",
        smtpHost, smtpPort, smtpUser, mailFrom, mailPrefix, siteUrl,
        // 비밀번호 칸을 비워 두면 저장된 값을 그대로 둔다
        ...(clear ? { smtpPass: "" } : pass ? { smtpPass: pass } : {}),
      };
    }
    case "login":
      return {
        sessionHours: intOrDefault(fd, "sessionHours", "로그인 유지 시간", 1, 720),
        passMin: intOrDefault(fd, "passMin", "비밀번호 최소 글자 수", 4, 32),
      };
    // 이미지는 저장 전에 검사해 두었다(saveSettingsAction)
    case "logo":
      return { logo: logo?.key ?? "" };
    case "screen": {
      const siteName = text(fd, "siteName", 20, "화면 이름");
      if (!siteName) throw new FormError("화면 이름을 입력해 주세요.");
      const per = (k: string, label: string) => intOrDefault(fd, k, label, 5, 200);
      return {
        siteName,
        perProjects: per("perProjects", "프로젝트 목록 페이지당 건수"),
        perPayments: per("perPayments", "페이먼트 목록 페이지당 건수"),
        perCards: per("perCards", "법인카드 목록 페이지당 건수"),
        perPartners: per("perPartners", "업체 목록 페이지당 건수"),
        perAudit: per("perAudit", "변경 기록 페이지당 건수"),
      };
    }
  }
}

/** 저장한 값이 언제부터 쓰이는지. 로그인 유지 시간은 로그인할 때 정해지고(session.startSession), 최소 글자 수는 비밀번호를 정할 때 본다 */
const WHEN: Partial<Record<Section, string>> = { login: "로그인 유지 시간은 다음 로그인부터, 비밀번호 최소 글자 수는 다음에 비밀번호를 정할 때부터 적용됩니다." };

export async function saveSettingsAction(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    const sec = str(fd, "section") as Section;
    if (!SECTIONS.includes(sec)) redirect(withMsg("/settings", "저장할 묶음을 알 수 없습니다. 화면을 새로 열어 다시 해 주세요.", "error"));
    await inSection(sec, async () => {
      // null = 기본 로고로 되돌리기
      const logo = sec === "logo" && fd.get("reset") !== "Y" ? await logoFrom(fd.get("logo")) : null;
      // 잠근 뒤 다시 읽은 지금 설정으로 묶음을 읽고, 화면을 열 때의 지문(_ver)과 견준다
      const changed = await saveSettings((cur) => readSection(sec, fd, cur, logo), me, async (c, cur, patch) => {
        if (sec === "logo") await storeLogo(c, logo);
        if (patch.teams) await assertTeamsEmpty(c, cur.teams, patch.teams);
        // 세금 구분의 계산이 바뀌면, 바꾸기 전 식으로 계산한 금액을 먼저 적어 둔다 (이미 올린 페이먼트의 표시·금액이 달라지지 않게).
        // 설정 저장과 한 트랜잭션: 적어 두기만 되고 설정이 안 바뀌거나, 설정만 바뀌고 적어 두기가 빠지는 반쪽 저장이 없다.
        // 바뀌었는지는 페이먼트에 실제로 적힌 세금 구분 이름마다 바꾸기 전·후 계산을 견줘 정한다(이름만 바뀌면 예전 이름으로 같은 식을 찾으므로 적어 두지 않는다.)
        // 세금 구분의 문을 먼저 잡는다: 저장 중인 페이먼트가 끝난 뒤에 읽고, 새 저장은 이 설정 저장이 끝날 때까지 기다린다
        if (!patch.taxRules) return;
        await lockTaxRules(c, "UPDATE");
        await holdActing(c); // 페이먼트를 잠그기 전에 누른 사람부터(차례는 db.ts 의 tx 주석)
        if (taxCalcChanged(cur.taxRules, patch.taxRules, await paymentTaxNames(c))) await freezePayCalcs(cur.taxRules, c);
      }, { keys: SECTION_KEYS[sec], ver: str(fd, "_ver", 40), stale: sec === "logo" ? STALE_LOGO : undefined });
      redirect(to(sec, changed.length ? `「${SECTION_NAME[sec]}」 설정을 저장했습니다. ${WHEN[sec] ?? "지금부터 적용됩니다."}` : "바뀐 내용이 없습니다."));
    });
  }, "/settings");
}

/** 시험 발송: 지금 저장된 설정으로 한 통 보내 본다 */
export async function testMailAction(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    await inSection("mail", async () => {
      const addr = text(fd, "to", 200, "수신 주소");
      if (!EMAIL.test(addr)) throw new FormError("시험 메일 수신 주소를 메일 주소 형식으로 입력해 주세요.");
      const cfg = smtpConfig(await getSettings());
      if (!cfg) throw new FormError("메일 서버 주소가 아직 없습니다. 위 칸을 채우고 저장한 뒤 시험해 주세요.");
      if (!isMailPort(cfg.port)) throw new FormError(`메일 포트가 ${cfg.port}입니다. ${MAIL_PORTS.join("·")} 가운데 하나로 저장한 뒤 시험해 주세요.`);
      const r = await sendTestMail(addr, me.neo_name);
      redirect(
        r.ok
          ? to("mail", `${addr} 로 시험 메일을 보냈습니다. 받은편지함(스팸함 포함)을 확인해 주세요.`)
          : to("mail", `시험 메일을 보내지 못했습니다. 실패 원인: ${r.error}`, "error"),
      );
    });
  }, "/settings");
}

/** 팀 이름 바꾸기: 설정의 팀 목록과 직원·프로젝트·페이먼트(결재한 팀)·법인카드에 적힌 팀 이름을 함께 바꾼다 */
export async function renameTeamAction(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    await inSection("teams", async () => {
      // 병행 기간(전환 전)에는 막는다(사용자 결정): 팀 이름은 직원·프로젝트·법인카드 옛 표에 글자로 적혀 있어,
      // 여기서 바꿔도 15분 가져오기와 전환이 예전 인트라넷의 옛 이름을 다시 넣는다(전환 뒤 직원이 목록에 없는 팀으로 남는다)
      if (!(await cutoverDone())) throw new FormError(TEAM_RENAME_WAIT);
      const from = str(fd, "from", 45);
      const next = text(fd, "to", 20, "새 팀 이름");
      if (!next) throw new FormError("새 팀 이름을 입력해 주세요.");
      if (next === from) throw new FormError("지금 이름과 같습니다.");
      // 팀 목록은 설정 잠금을 잡은 뒤 다시 읽은 지금 값으로 만든다 (그사이 다른 관리팀이 더한 팀을 지우지 않게)
      // 적힌 이름 바꾸기·팀 목록 저장·변경 기록은 한 트랜잭션: 하나만 되면 권한이 반쯤 바뀐 상태가 남는다
      let n = { members: 0, leaders: 0, projects: 0, payments: 0, cards: 0, events: 0, leaves: 0 };
      await saveSettings((cur) => {
        if (!cur.teams.includes(from)) throw new FormError("이름을 바꿀 팀을 선택해 주세요. (그사이 팀 목록이 바뀌었으면 화면을 새로 불러와 주세요)");
        // 대소문자만 다른 이름도 같은 팀으로 본다(DB가 가리지 않음). 바꾼 뒤의 전체 목록으로 확인한다
        if (allSubteamsOf(cur).some((t) => t !== from && sameName(t, next)))
          throw new FormError(`「${next}」 팀이 이미 있습니다. 두 팀을 합치려면 「직원 현황」에서 직원을 옮겨 주세요.`);
        const teams = cur.teams.map((t) => (t === from ? next : t));
        const bad = checkTeams(teams);
        if (bad) throw new FormError(bad);
        return { teams };
      }, me, async (c) => {
        n = await renameSubteam(from, next, c);
        await audit(me, { kind: "setting", action: "수정", title: `팀 이름 바꾸기: ${from} → ${next}`, note: `직원 ${n.members}명, 팀장 ${n.leaders}명, 프로젝트 ${n.projects}건, 페이먼트의 결재 팀 ${n.payments}건, 법인카드 ${n.cards}건, 캘린더 일정 ${n.events}건, 연차 신청 ${n.leaves}건의 팀 이름을 함께 바꿨습니다.` }, c);
      }, null);
      redirect(to("teams", `「${from}」 팀 이름을 「${next}」${josa(next, "으로")} 바꿨습니다. 직원 ${n.members}명, 프로젝트 ${n.projects}건, 페이먼트의 결재 팀 ${n.payments}건, 법인카드 ${n.cards}건, 캘린더 일정 ${n.events}건, 연차 신청 ${n.leaves}건의 이름도 함께 바꿨습니다.`));
    });
  }, "/settings");
}

/**
 * 리저브 메뉴 열기·닫기(12-24 사용자 결정). 일반 설정 묶음과 따로 저장한다: 닫기는 잔액이 0원이고 사용 예정이 없을 때만이라,
 * 메뉴 열림의 문을 잡은 뒤 장부를 다시 세서 막는다(settings.holdMenuSwitch: 리저브 쓰기도 같은 문을 잡아 세는 사이에 새 기록이 끼어들지 않는다).
 */
export async function reserveMenuAction(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    await inSection("reserve", async () => {
      const on = fd.get("on") === "Y";
      const changed = await saveSettings({ reserveOn: on }, me, on ? undefined : async (c) => {
        await holdMenuSwitch("reserve", c);
        const why = closeBlock(await ledgerTotals(c), await cutoverDone(c));
        if (why) throw new FormError(why);
      }, null);
      redirect(to("reserve", !changed.length ? (on ? "이미 열려 있습니다." : "이미 닫혀 있습니다.") : on ? "리저브 메뉴를 열었습니다. 왼쪽 메뉴에 「리저브」가 표시됩니다." : "리저브 메뉴를 닫았습니다. 입력해 둔 기록은 그대로 남아 있고, 다시 열면 그대로 표시됩니다."));
    });
  }, "/settings");
}

/** 연차 메뉴 열기·닫기(12-30 사용자 결정 「리저브처럼 끄고 켤 수 있게」). 닫기는 승인 대기 신청이 없을 때만이다 */
export async function leaveMenuAction(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    await inSection("leave", async () => {
      const on = fd.get("on") === "Y";
      let again = false;
      const changed = await saveSettings({ leaveOn: on }, me, async (c) => {
        await holdMenuSwitch("leave", c);
        if (on) { again = await openedBefore(c); return void (await startCounting(c)); }
        const why = await leaveCloseBlock(c);
        if (why) throw new FormError(why);
      }, null);
      redirect(to("leave", !changed.length ? (on ? "이미 열려 있습니다." : "이미 닫혀 있습니다.") : on ? `연차 메뉴를 열었습니다.${again ? " 닫혀 있던 동안 사용한 연차는 지난 날짜로 신청하거나 공제로 입력합니다." : ""}` : "연차 메뉴를 닫았습니다. 입력한 내역은 그대로 유지됩니다."));
    });
  }, "/settings");
}
