"use server";
import { redirect } from "next/navigation";
import { requireAdminTeam } from "@/lib/session";
import { FormError, intOf, str, text, withMsg } from "@/lib/form";
import { run } from "@/lib/action";
import { nowKst } from "@/lib/db";
import { getSettings, saveSettings } from "@/lib/settings";
import { checkTaxOptions, checkTeams, linesOf, type Settings } from "@/lib/settingsRules";
import { memberCountBySubteam } from "@/lib/repo/members";
import { sendTestMail, smtpConfig } from "@/lib/mail";

const SECTIONS = ["years", "teams", "payment", "mail", "login", "screen"] as const;
type Section = (typeof SECTIONS)[number];
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

const to = (sec: string, msg: string, kind: "msg" | "error" = "msg") => withMsg(`/settings?sec=${sec}`, msg, kind);

/** 입력 오류는 그 묶음 자리에서 보여 준다 (긴 화면 맨 위로 올라가 찾지 않게) */
async function inSection<T>(sec: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof FormError) redirect(to(sec, e.message, "error"));
    throw e;
  }
}

/** 빈칸이면 null(자동), 아니면 범위 안의 해 */
function yearOf(fd: FormData, k: string, label: string): number | null {
  const v = str(fd, k, 10);
  if (!v) return null;
  return intOf(v, label, { min: 2000, max: 2100 });
}

async function readSection(sec: Section, fd: FormData, cur: Settings): Promise<Partial<Settings>> {
  switch (sec) {
    case "years": {
      const yearFrom = yearOf(fd, "yearFrom", "첫 해");
      const yearTo = yearOf(fd, "yearTo", "마지막 해");
      if (yearFrom && yearTo && yearFrom > yearTo) throw new FormError("첫 해가 마지막 해보다 늦습니다.");
      const kst = nowKst();
      const thisYear = Number(kst.slice(0, 4));
      const codeYear = str(fd, "codeYear", 10);
      if (codeYear && !/^\d{2}$/.test(codeYear)) throw new FormError("번호 연도는 두 자리 숫자로 적어 주세요. (예: 2027년이면 27) 비워 두면 등록한 해를 씁니다.");
      const near = [thisYear - 1, thisYear, thisYear + 1].map((y) => String(y).slice(2));
      if (codeYear && !near.includes(codeYear))
        throw new FormError(`번호 연도는 작년·올해·내년(${near.join(", ")}) 가운데 하나만 정할 수 있습니다. 잘못 적어 번호가 엉뚱한 해로 나가는 것을 막기 위해서입니다.`);
      // 정한 해 안에서만 쓰이도록 정한 해를 같이 적어 둔다 (값이 그대로면 처음 정한 해를 유지)
      const codeYearSetIn = !codeYear ? "" : codeYear === cur.codeYear && cur.codeYearSetIn === String(thisYear) ? cur.codeYearSetIn : String(thisYear);
      return { yearFrom, yearTo, codeYear, codeYearSetIn };
    }
    case "teams": {
      const teams = linesOf(str(fd, "teams", 2000));
      const bad = checkTeams(teams);
      if (bad) throw new FormError(bad);
      const counts = await memberCountBySubteam();
      const gone = cur.teams.filter((t) => !teams.includes(t) && (counts.get(t) ?? 0) > 0);
      if (gone.length)
        throw new FormError(`「${gone.join("」, 「")}」에는 아직 직원(또는 그 팀 팀장 역할인 직원)이 있어 뺄 수 없습니다. 「직원현황」에서 먼저 다른 팀으로 옮겨 주세요.`);
      return { teams };
    }
    case "payment": {
      const taxOptions = linesOf(str(fd, "taxOptions", 2000));
      const bad = checkTaxOptions(taxOptions);
      if (bad) throw new FormError(bad);
      return { taxOptions, signAdmin: text(fd, "signAdmin", 45, "관리팀 결재란 이름"), signCeo: text(fd, "signCeo", 45, "대표 결재란 이름") };
    }
    case "mail": {
      const smtpHost = text(fd, "smtpHost", 200, "메일 서버 주소");
      if (smtpHost && !/^[A-Za-z0-9.-]+$/.test(smtpHost)) throw new FormError("메일 서버 주소는 smtp.gmail.com 처럼 영문·숫자·점만 적어 주세요. (https:// 나 포트 번호는 빼고)");
      const smtpPort = intOf(str(fd, "smtpPort", 10) || "587", "포트", { min: 1, max: 65535 });
      const smtpUser = text(fd, "smtpUser", 200, "메일 계정");
      const mailFrom = text(fd, "mailFrom", 200, "보내는 주소");
      if (mailFrom && !EMAIL.test(mailFrom)) throw new FormError("보내는 주소는 메일 주소 하나로 적어 주세요. (예: intranet@plant8.co.kr)");
      const mailPrefix = text(fd, "mailPrefix", 50, "제목 머리말");
      const siteUrl = text(fd, "siteUrl", 200, "인트라넷 주소").replace(/\/+$/, "");
      if (siteUrl && !/^https?:\/\/[^\s/]+(\/[^\s]*)?$/.test(siteUrl)) throw new FormError("인트라넷 주소는 https:// 로 시작하는 주소로 적어 주세요.");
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
        sessionHours: intOf(str(fd, "sessionHours", 10), "로그인 유지 시간", { min: 1, max: 720, empty: -1 }),
        passMin: intOf(str(fd, "passMin", 10), "비밀번호 최소 글자 수", { min: 4, max: 32, empty: -1 }),
      };
    case "screen": {
      const siteName = text(fd, "siteName", 20, "화면 이름");
      if (!siteName) throw new FormError("화면 이름을 적어 주세요.");
      const per = (k: string, label: string) => intOf(str(fd, k, 10), label, { min: 5, max: 200, empty: -1 });
      return {
        siteName,
        perProjects: per("perProjects", "프로젝트 목록 한 쪽 개수"),
        perPayments: per("perPayments", "페이먼트 목록 한 쪽 개수"),
        perCards: per("perCards", "법인카드 목록 한 쪽 개수"),
        perPartners: per("perPartners", "업체 목록 한 쪽 개수"),
      };
    }
  }
}

const NAME: Record<Section, string> = {
  years: "년도·프로젝트 번호",
  teams: "팀 목록",
  payment: "지급요청서",
  mail: "반려 메일",
  login: "로그인·비밀번호",
  screen: "화면",
};

export async function saveSettingsAction(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    const sec = str(fd, "section") as Section;
    if (!SECTIONS.includes(sec)) redirect(withMsg("/settings", "저장할 묶음을 알 수 없습니다. 화면을 새로 열어 다시 해 주세요.", "error"));
    await inSection(sec, async () => {
      const changed = await saveSettings(await readSection(sec, fd, await getSettings()), me);
      redirect(to(sec, changed.length ? `「${NAME[sec]}」 설정을 저장했습니다. 지금부터 적용됩니다.` : "바뀐 내용이 없습니다."));
    });
  }, "/settings");
}

/** 시험 발송: 지금 저장된 설정으로 한 통 보내 본다 */
export async function testMailAction(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    await inSection("mail", async () => {
      const addr = text(fd, "to", 200, "받을 주소");
      if (!EMAIL.test(addr)) throw new FormError("시험 메일을 받을 주소를 메일 주소 형식으로 적어 주세요.");
      if (!smtpConfig(await getSettings())) throw new FormError("메일 서버 주소가 아직 없습니다. 위 칸을 채우고 저장한 뒤 시험해 주세요.");
      const r = await sendTestMail(addr, me.neo_name);
      redirect(
        r.ok
          ? to("mail", `${addr} 로 시험 메일을 보냈습니다. 받은편지함(스팸함 포함)을 확인해 주세요.`)
          : to("mail", `시험 메일을 보내지 못했습니다. 메일 서버가 알려 준 까닭: ${r.error}`, "error"),
      );
    });
  }, "/settings");
}
