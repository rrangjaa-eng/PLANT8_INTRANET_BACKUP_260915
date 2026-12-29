/** 메일 발송 결과와 발송 기록은 따로다: 기록에 실패해도 보낸 메일을 「보내지 못했다」고 알리지 않는다(다시 보내면 두 통이 간다) */
import { beforeEach, describe, expect, it, vi } from "vitest";

const send = vi.fn(), log = vi.fn();
vi.mock("server-only", () => ({}));
vi.mock("nodemailer", () => ({ default: { createTransport: () => ({ sendMail: send }) } }));
vi.mock("@/lib/settings", () => ({ getSettings: async () => ({ mailOn: true, mailPrefix: "[시험]", siteUrl: "", siteName: "시험", smtpHost: "mail.test", smtpPort: 587, smtpUser: "", smtpPass: "", mailFrom: "a@mail.test" }) }));
vi.mock("@/lib/repo/members", () => ({ getMemberById: async () => ({ neo_name: "직원", neo_mail: "b@mail.test" }) }));
vi.mock("@/lib/repo/projects", () => ({ getProject: async () => ({ project_name: "행사" }) }));
vi.mock("@/lib/repo/payments", () => ({ logMail: log }));

const { sendRejectMail, sendTestMail } = await import("@/lib/mail");
const reject = () => sendRejectMail({ num: 7, pro_num: 1, pay_wirteid: "x" } as never, "leaderReject", "팀장", "사유");

describe("메일 발송과 기록", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    send.mockReset().mockResolvedValue({});
    log.mockReset().mockRejectedValue(new Error("DB 끊김"));
  });
  it("메일이 갔으면 기록에 실패해도 보낸 것으로 알리고, 실패로 다시 적지 않는다", async () => {
    expect(await reject()).toBe("sent");
    expect(await sendTestMail("b@mail.test", "관리팀")).toEqual({ ok: true, error: "" });
    expect(log.mock.calls.map((c) => c[3])).toEqual(["sent", "sent"]);
  });
  it("메일이 안 갔으면 기록에 실패해도 메일 서버가 알린 까닭을 돌려준다", async () => {
    send.mockRejectedValue(new Error("주소 없음"));
    expect(await reject()).toBe("failed");
    expect(await sendTestMail("b@mail.test", "관리팀")).toEqual({ ok: false, error: "주소 없음" });
  });
});
