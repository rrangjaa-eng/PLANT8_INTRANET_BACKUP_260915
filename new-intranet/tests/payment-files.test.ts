/**
 * 페이먼트 증빙 파일: 누가 보고 올리고 뺄 수 있는가, 저장 전 파일이 남았다가 붙는가, 승인 뒤 추가만 되는가,
 * 증빙이 바뀌면 결재 지문이 바뀌는가, 떨어진 파일·보관 기간이 지난 파일이 지워지는가, 한 번에 받는 zip 이 온전한가.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { crc32 } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
/** 내용을 지우는 순간에 끼어든다(없으면 그대로 지운다) */
const removing = vi.hoisted(() => ({ hook: null as null | (() => Promise<void>) }));
vi.mock("@/lib/fileStore", async (real) => {
  const m = await real<typeof import("@/lib/fileStore")>();
  return { ...m, removeFile: async (key: string) => (removing.hook ? removing.hook() : m.removeFile(key)) };
});
import { dbUp } from "./dbUp";
import { exec, nowKst, one, pool, rows, tx, type Row } from "@/lib/db";
import { savePaymentAccount } from "@/lib/repo/accounts";
import { lastEdit } from "@/lib/repo/lastEdit";
import { BusyError } from "@/lib/form";
import { verOf } from "@/lib/ver";
import type { Member } from "@/lib/roles";
import { cleanFileName, FILE_KEEP_YEARS, guessKind, isHeic, MAX_DRAFT_FILES, MAX_FILE_BYTES, MAX_FILES, RESTORE_DAYS, filesSeen, sniffMime, UNLINKED_KEEP_DAYS } from "@/lib/fileKinds";
import { shrinkSize } from "@/lib/fileClient";
import { disposition, withBody } from "@/lib/fileHttp";
import { uniqueNames, zipFits, zipStream, type ZipEntry } from "@/lib/zip";
import { addFile, attachDrafts, cancelUpload, checkFilesSeen, draftKey, LateAsk, partyOf, SameFile, filesOfDraft, filesOfPayment, projectFiles, pruneFiles, pruneSoon, setFileKind, takeOffFile, viewPayment, visibleFile } from "@/lib/repo/paymentFiles";
import { CUTOVER_CONSTRAINTS } from "@/lib/constraints";
import { CUTOVER_WIPE, getCutover, wipeSql } from "@/lib/cutover";
import { goneSql } from "@/lib/paymentTables";
import { dropCutoverFiles, dropLeftFiles } from "@/lib/cutoverFiles";
import { applyPaymentAction, deletePayment, getPayment, lockLines, lockPayment, PAYMENT_BODY, PAYMENT_DELETE_VER, PAYMENT_LOCK_TX, PAYMENT_VER } from "@/lib/repo/payments";
import { getProject } from "@/lib/repo/projects";
import { setPaymentLines } from "@/lib/repo/paymentLines";
import { openFile } from "@/lib/fileStore";
import { startFakeGcp } from "./fakeGcp";
import { likeStart } from "./likeStart";
import { noteActing, savedState, withOnceSlot } from "@/lib/once";
import { readPayment } from "@/lib/repo/paymentRead";

/** 화면에서 누른 것처럼: 로그인한 사람을 적은 요청 안에서 부른다 */
const as = <T>(m: Member, fn: () => Promise<T>) => withOnceSlot(async () => { noteActing(m); return fn(); });

const PDF = Buffer.from("%PDF-1.4\n시험\n%%EOF");
/** 부를 때마다 다른 파일. 같은 파일을 두 번 올리면 한 번만 붙는다(SameFile) */
let made = 0;
const pdf = () => Buffer.from(`%PDF-1.4\n시험 ${++made}\n%%EOF`);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("png")]);
/** 직원 번호는 사람마다 다르다 */
let lastNo = 990_000;
const who = (id: string, sub: string, manager = ""): Member => ({ neo_no: ++lastNo, neo_id: id, neo_name: id, neo_team: "기획실", neo_subteam: sub, neo_manager: manager, neo_auth: 1 }) as unknown as Member;

describe("파일 규칙", () => {
  it("형식은 이름이 아니라 머리 바이트로 정한다", () => {
    expect(sniffMime(PDF)).toBe("application/pdf");
    expect(sniffMime(PNG)).toBe("image/png");
    expect(sniffMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffMime(Buffer.from("RIFF0000WEBPVP8 "))).toBe("image/webp");
    for (const bad of ["<html><script>", "<svg xmlns=", "MZ", "GIF89a", ""]) expect(sniffMime(Buffer.from(bad))).toBeNull();
    expect(isHeic(Buffer.from("\0\0\0\x18ftypheic"))).toBe(true);
  });
  it("이름은 경로·제어 글자를 떼고 확장자를 실제 형식에 맞춘다", () => {
    expect(cleanFileName("..\\..\\견적서.exe", "application/pdf")).toBe("견적서.exe.pdf");
    expect(cleanFileName("a/b/영수증\u202e.PNG", "image/jpeg")).toBe("영수증.jpg");
    expect(cleanFileName("😀", "image/png")).toBe("첨부.png");
    expect(cleanFileName("가".repeat(400), "application/pdf").length).toBeLessThanOrEqual(200);
    // 맥에서 온 풀어쓴 한글
    expect(guessKind("세금계산서.pdf".normalize("NFD"))).toBe("세금계산서");
    expect(guessKind("사업자등록증 사본.jpg")).toBe("사업자등록증");
    expect(guessKind("IMG_0001.jpg")).toBe("기타");
  });
  it("사진은 짧은 변 기준으로 줄이고 키우지 않는다", () => {
    expect(shrinkSize(4032, 3024)).toEqual({ w: 2400, h: 1800 });
    expect(shrinkSize(1080, 9000)).toEqual({ w: 1080, h: 9000 });
    const s = shrinkSize(20000, 5000);
    expect(s.w * s.h).toBeLessThanOrEqual(16_000_000);
  });
  it("크기를 속여 보내도 한도에서 멈춘다", async () => {
    const big = new ReadableStream<Uint8Array>({ pull(c) { c.enqueue(new Uint8Array(1024 * 1024)); } });
    await expect(withBody(new Request("http://x", { method: "POST", body: big, duplex: "half" } as RequestInit), async () => 0, 3_000_000)).rejects.toThrow("MB까지");
    expect(MAX_FILE_BYTES).toBeLessThan(32 * 1024 * 1024); // Cloud Run 요청 한도
  });
  it("큰 파일이 한꺼번에 몰리면 메모리를 넘기 전에 잠시 뒤 다시 하라고 하고, 끝나면 자리를 돌려준다", async () => {
    const send = (fn: (d: Uint8Array) => Promise<unknown>) => withBody(new Request("http://x", { method: "POST", body: PDF, headers: { "content-length": String(MAX_FILE_BYTES) } }), fn);
    let free!: () => void, full = 0;
    const wait = new Promise<void>((r) => { free = r; });
    const all = Array.from({ length: 30 }, () => send(async (d) => { expect(Buffer.from(d)).toEqual(PDF); await wait; }).catch((e) => { expect(e).toBeInstanceOf(BusyError); full++; }));
    await new Promise((r) => setTimeout(r, 50));
    expect(30 - full).toBe(12);
    free();
    await Promise.all(all);
    await expect(Promise.all(Array.from({ length: 12 }, () => send(async () => 1)))).resolves.toHaveLength(12);
    await expect(send(async () => { throw new Error("보관함 오류"); })).rejects.toThrow("보관함 오류");
    await expect(Promise.all(Array.from({ length: 12 }, () => send(async () => 1)))).resolves.toHaveLength(12);
  });
  it("내려받는 이름에 따옴표·줄바꿈이 머리글을 깨지 않는다", () => {
    const d = disposition("attachment", `증"빙'\r\n(1).pdf`);
    expect(d).not.toMatch(/[\r\n]/);
    expect(d.match(/"/g)).toHaveLength(2);
  });
});

/** zip 을 다시 읽는다(중앙 목록 기준) */
function readZip(b: Buffer) {
  const end = b.length - 22, n = b.readUInt16LE(end + 10), out: Record<string, Buffer> = {};
  expect(b.readUInt32LE(end)).toBe(0x06054b50);
  let at = b.readUInt32LE(end + 16);
  for (let i = 0; i < n; i++) {
    const crc = b.readUInt32LE(at + 16), size = b.readUInt32LE(at + 24), len = b.readUInt16LE(at + 28), local = b.readUInt32LE(at + 42);
    const name = b.subarray(at + 46, at + 46 + len).toString("utf8");
    const from = local + 30 + b.readUInt16LE(local + 26), data = b.subarray(from, from + size);
    expect(crc32(data)).toBe(crc);
    out[name] = data;
    at += 46 + len;
  }
  return out;
}
async function* once(b: Buffer) { yield b; }
const entry = (name: string, b: Buffer): ZipEntry => ({ name, bytes: b.length, crc32: crc32(b), open: async () => once(b) });

describe("증빙 한 번에 받기 zip", () => {
  it("한글 이름·내용이 그대로고, 빠진 파일은 안내 글로 남는다", async () => {
    const parts: Uint8Array[] = [];
    for await (const c of zipStream([entry("가/견적서.pdf", PDF), { ...entry("가/없음.pdf", PDF), open: async () => null }, entry("나.png", PNG)], (m) => entry("안내.txt", Buffer.from(m.join())))) parts.push(c);
    const got = readZip(Buffer.concat(parts));
    expect(Object.keys(got)).toEqual(["가/견적서.pdf", "나.png", "안내.txt"]);
    expect(got["가/견적서.pdf"].equals(PDF)).toBe(true);
    expect(got["안내.txt"].toString()).toBe("가/없음.pdf");
  });
  it("내용이 기록한 크기와 다르면 온전한 것처럼 끝내지 않는다", async () => {
    await expect(async () => { for await (const _ of zipStream([{ ...entry("a", PDF), bytes: PDF.length + 1 }], () => null)); }).rejects.toThrow("크기");
  });
  it("담을 수 없는 크기·개수는 받기 전에 안다", () => {
    const e = (bytes: number) => ({ name: "a.pdf", bytes });
    expect(zipFits([e(10)])).toBe(true);
    expect(zipFits(Array.from({ length: 410 }, () => e(10 * 1024 * 1024)))).toBe(false);
    expect(zipFits(Array.from({ length: 0xffff }, () => e(1)))).toBe(false);
  });
  it("긴 이름은 잘라도 확장자·번호가 남고 겹치지 않는다", () => {
    const got = uniqueNames([1, 2, 3].map(() => `P.NO 1 가/견적서_${"가".repeat(190)}.pdf`)).map((n) => n.split("/")[1]);
    expect(new Set(got).size).toBe(3);
    for (const n of got) expect(Buffer.byteLength(n)).toBeLessThanOrEqual(160);
    expect(got[2]).toMatch(/가 \(3\)\.pdf$/);
  });
  it("같은 이름은 번호를 붙인다", () => expect(uniqueNames(["a/x.pdf", "a/X.pdf", "a/x.pdf", "b/x.pdf"])).toEqual(["a/x.pdf", "a/X (2).pdf", "a/x (3).pdf", "b/x.pdf"]));
});

/** 화면이 본 그대로(files 를 주면 그 증빙만 다르게) 삭제한다 */
async function delPay(num: number, by: Member, files?: string) {
  const p = (await getPayment(num))!;
  return deletePayment(num, by, verOf(p, PAYMENT_DELETE_VER), files ?? p.body_files!);
}
/** 삭제 기록에 남은 증빙 이름 */
const deletedNames = async (num: number) => {
  const r = await one<{ detail: string }>("SELECT detail FROM app_audit_log WHERE kind = 'payment' AND action = '삭제' AND target_num = ? ORDER BY id DESC LIMIT 1", [num]);
  return JSON.parse(r!.detail).values.file_names;
};

describe("페이먼트에 붙이고 빼기", () => {
  const me = who("__tf_me", "기획1팀"), team = who("__tf_team", "기획1팀"), other = who("__tf_other", "기획2팀"), leader = who("__tf_lead", "기획1팀", "기획1팀");
  const mgmt = { ...who("__tf_mgmt", "관리팀", "admin"), neo_team: "경영관리" } as Member;
  let up = false, pro = 0, dir = "";
  const lines: number[] = [];
  const addLines = async (n: number) => {
    const out: number[] = [];
    for (let i = 0; i < n; i++) out.push((await exec("INSERT INTO QUOTATION_LINE (pro_num, quo_execute, quo_company) VALUES (?, 1000, '가업체')", [pro])).insertId);
    return out;
  };
  const newPay = async (line: number, by = me.neo_id) => {
    const id = (await exec("INSERT INTO QUOTATION_PAYMENT (pro_num, pay_wirteid, pay_money, tax, com_name, remark, REQ_MANAGER, REQ_ADMIN, REQ_CEO, app_date) VALUES (?, ?, '1,100', '', '가업체', '시험', 'N', 'N', 'N', '2026-12-28')", [pro, by])).insertId;
    await setPaymentLines(id, [line], pool());
    return id;
  };
  const put = (m: Member, pay: number, name = "견적서.pdf", data: Uint8Array = pdf(), lateOk = true) => addFile(m, { pay }, { name, kind: guessKind(name), data, lateOk });
  /** 내용이 남아 있는(지우지 않은) 파일 */
  const keys = async () => (await rows<{ obj_key: string }>("SELECT obj_key FROM app_file WHERE by_id LIKE ? AND wiped_at IS NULL", [likeStart("__tf")])).map((r) => r.obj_key);
  const col = async (id: number, c: string) => (await one<Record<string, string | null>>(`SELECT ${c} v FROM app_file WHERE id = ?`, [id]))?.v;
  const notes = async (pay: number) => (await rows<{ detail: string }>("SELECT detail FROM app_audit_log WHERE target_num = ? ORDER BY id", [pay])).map((r) => JSON.parse(r.detail).note as string | undefined);

  beforeAll(async () => {
    up = await dbUp();
    if (!up) return;
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "p8files-"));
    process.env.FILE_DIR = dir;
    delete process.env.FILE_BUCKET;
    for (const m of [me, team, other, leader, mgmt])
      m.neo_no = (await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?,?,?,?,?,1)", [m.neo_id, m.neo_name, m.neo_team, m.neo_subteam, m.neo_manager])).insertId;
    pro = (await exec("INSERT INTO fone_project (writeid, project_name, team, subteam) VALUES (?, '[시험] 증빙', '기획실', '기획1팀')", [me.neo_id])).insertId;
    lines.push(...(await addLines(6)));
  });
  afterAll(async () => {
    if (up) {
      await exec("DELETE FROM app_payment_file WHERE pay_num IN (SELECT num FROM QUOTATION_PAYMENT WHERE pro_num = ?)", [pro]);
      await exec("DELETE FROM app_payment_account WHERE pay_num IN (SELECT num FROM QUOTATION_PAYMENT WHERE pro_num = ?)", [pro]);
      await exec("DELETE FROM app_payment_line WHERE pay_num IN (SELECT num FROM QUOTATION_PAYMENT WHERE pro_num = ?)", [pro]);
      for (const t of ["QUOTATION_PAYMENT", "QUOTATION_LINE", "fone_project", "app_audit_log"]) await exec(`DELETE FROM ${t} WHERE pro_num = ?`, [pro]);
      await exec("DELETE FROM app_file WHERE by_id LIKE ?", [likeStart("__tf")]);
      await exec("DELETE FROM fone_member WHERE neo_id LIKE ?", [likeStart("__tf")]);
      fs.rmSync(dir, { recursive: true, force: true });
    }
    await pool().end();
  });

  it("저장 전 파일은 올린 사람에게만 보이고, 저장하면 페이먼트에 붙는다", async (ctx) => {
    if (!up) return ctx.skip();
    const t = { pro, lines: [lines[0], lines[1]] };
    const [f] = await addFile(me, t, { name: "견적서.pdf", kind: "견적서", data: pdf() });
    // 항목을 고른 차례가 달라도 같은 묶음이다
    expect((await filesOfDraft(me, pro, [lines[1], lines[0]])).map((x) => x.id)).toEqual([f.id]);
    expect(draftKey(pro, [lines[0]])).not.toBe(draftKey(pro, [lines[0], lines[1]]));
    expect(await filesOfDraft(team, pro, t.lines)).toEqual([]);
    await expect(visibleFile(team, f.id)).rejects.toThrow("찾을 수 없습니다");
    await expect(visibleFile(mgmt, f.id)).rejects.toThrow("찾을 수 없습니다");
    const pay = await newPay(lines[0]);
    expect(await tx((c) => attachDrafts(me, pro, t.lines, pay, c))).toEqual({ n: 1, others: "" });
    expect((await filesOfPayment(pay)).map((x) => x.id)).toEqual([f.id]);
    expect(await filesOfDraft(me, pro, t.lines)).toEqual([]);
    expect((await viewPayment(leader, pay)).facts).toMatchObject({ num: pay, company: "가업체", supply: "1,000", pay: "1,100" });
  });

  it("저장 전 파일을 올리는 사이 담당 팀이 바뀌어 등록 화면을 열 수 없게 되면 첨부하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const t = { pro, lines: [lines[4]] };
    const { subteam } = (await getProject(pro))!;
    let sent!: Promise<unknown>;
    try {
      await tx(async (c) => {
        await exec("UPDATE fone_project SET subteam = '다른팀', common_project = 'N' WHERE pro_num = ?", [pro], c);
        sent = addFile(me, t, { name: "a.pdf", kind: "기타", data: pdf() }).catch((e) => e);
        await new Promise((r) => setTimeout(r, 800)); // 앞 확인을 지나 잠금을 기다린다
      });
      expect(await sent).toMatchObject({ message: expect.stringContaining("담당 팀") });
      expect(await filesOfDraft(me, pro, t.lines)).toEqual([]);
    } finally {
      await exec("UPDATE fone_project SET subteam = ? WHERE pro_num = ?", [subteam, pro]);
    }
  });

  it("숫자가 아닌 옛 지급 금액은 0이 아니라 적힌 대로 보인다", async (ctx) => {
    if (!up) return ctx.skip();
    const pay = await newPay(lines[2]);
    for (const [raw, shown] of [["미정", "미정"], ["", "확인할 수 없음"], ["0", "0"]]) {
      await exec("UPDATE QUOTATION_PAYMENT SET pay_money = ? WHERE num = ?", [raw, pay]);
      expect((await viewPayment(me, pay)).facts.pay).toBe(shown);
    }
  });

  it("확실히 가려내지 못한 옛 계좌는 바로 보기에서도 짐작한 번호 대신 원문을 보인다", async (ctx) => {
    if (!up) return ctx.skip();
    const pay = await newPay(lines[2]), odd = "국민 010-1234-5678 / 123456-78-901234 예금주나";
    await exec("DELETE FROM app_payment_account WHERE pay_num = ?", [pay]);
    await exec("UPDATE QUOTATION_PAYMENT SET pay_account = ? WHERE num = ?", [odd, pay]);
    expect((await viewPayment(me, pay)).facts.account).toEqual({ bank: "", account: odd, holder: "", sure: false });
    await savePaymentAccount(pay, { bank: "KB국민은행", account: "123456-78-901234", holder: "예금주나" });
    expect((await viewPayment(me, pay)).facts.account).toEqual({ bank: "KB국민은행", account: "123456-78-901234", holder: "예금주나", sure: true });
  });

  it("결재·지급예정일 양식은 모두 올리는 중인 증빙을 지킨다", () => {
    for (const [file, skip] of [["src/components/PaymentButtons.tsx", 0], ["src/app/(app)/payments/request/page.tsx", 1]] as const) {
      const forms = fs.readFileSync(file, "utf8").match(/<ActionForm\b[\s\S]*?<\/ActionForm>/g)!;
      // 페이먼트 저장 양식은 증빙 칸(PayFiles)이 그 안에 있어 스스로 막는다
      expect(forms.filter((f) => !f.includes("<FilesHold"))).toHaveLength(skip);
      if (skip) expect(forms.find((f) => !f.includes("<FilesHold"))).toContain("savePaymentAction");
    }
  });

  it("바로 보기는 읽는 사이 고쳐 저장해도 모두 같은 때의 값을 보인다", async (ctx) => {
    if (!up) return ctx.skip();
    const pay = await newPay(lines[3]);
    await exec("UPDATE QUOTATION_PAYMENT SET pay_money = '1,100' WHERE num = ?", [pay]);
    await savePaymentAccount(pay, { bank: "옛은행", account: "111-111", holder: "옛" });
    const [f] = await put(me, pay);
    // 옛 금액 표를 잠가, 바로 보기가 페이먼트를 읽은 뒤 증빙을 읽기 전에 멈추게 한다
    const c = await pool().getConnection();
    try {
      await c.query("LOCK TABLES app_payment_calc WRITE");
      const view = viewPayment(me, pay);
      for (let i = 0; ; i++) {
        const [w] = await c.query<Row[]>("SHOW FULL PROCESSLIST");
        if (w.some((x) => String(x.State).includes("metadata lock") && String(x.Info).includes("app_payment_calc"))) break;
        if (i > 100) throw new Error("바로 보기가 멈추지 않음");
        await new Promise((r) => setTimeout(r, 30));
      }
      await exec("UPDATE QUOTATION_PAYMENT SET pay_money = '2,200' WHERE num = ?", [pay]);
      await exec("UPDATE app_payment_account SET bank = '새은행' WHERE pay_num = ?", [pay]);
      await setFileKind(me, { pay }, f.id, "계약서");
      await c.query("UNLOCK TABLES");
      const seen = await view;
      expect(seen.facts).toMatchObject({ pay: "1,100", account: { bank: "옛은행" } });
      expect(seen.files[0].kind).toBe("견적서");
    } finally {
      await c.query("UNLOCK TABLES");
      c.release();
    }
    expect((await viewPayment(me, pay)).facts).toMatchObject({ pay: "2,200", account: { bank: "새은행" } });
  });

  it("페이먼트 화면·인쇄본도 같은 읽기(readPayment)만 쓴다", () => {
    const page = fs.readFileSync(path.join(__dirname, "../src/app/(app)/payments/request/page.tsx"), "utf8");
    expect(page).toContain("await readPayment(");
    expect(page).not.toMatch(/\b(getPayment|paymentAccount|paymentAmount|frozenCalcs|dueOf|dateReasonOf|filesOfPayment|signers|approvalLog)\(/);
    // 행사명·클라이언트도 따로 다시 읽지 않는다
    expect(page).toContain("return snapshot(() => requestView(me, raw, st));");
  });

  it("저장이 되돌아가면 저장 전 파일로 그대로 남는다", async (ctx) => {
    if (!up) return ctx.skip();
    await addFile(me, { pro, lines: [lines[5]] }, { name: "a.pdf", kind: "기타", data: pdf() });
    await expect(tx(async (c) => { await attachDrafts(me, pro, [lines[5]], 1, c); throw new Error("거절"); })).rejects.toThrow("거절");
    expect(await filesOfDraft(me, pro, [lines[5]])).toHaveLength(1);
  });

  it("볼 수 없는 사람은 못 열고, 등록자·관리팀만 올리고 뺀다", async (ctx) => {
    if (!up) return ctx.skip();
    const pay = await newPay(lines[2]);
    const [f] = await put(me, pay);
    for (const m of [other, team]) {
      await expect(visibleFile(m, f.id)).rejects.toThrow("찾을 수 없습니다");
      await expect(viewPayment(m, pay)).rejects.toThrow("찾을 수 없습니다");
      await expect(put(m, pay)).rejects.toThrow("찾을 수 없습니다");
      expect((await projectFiles(m, (await getProject(pro))!)).filter((x) => x.pay === pay)).toEqual([]);
    }
    // 팀장은 보기만
    expect((await visibleFile(leader, f.id)).name).toBe("견적서.pdf");
    await expect(put(leader, pay)).rejects.toThrow("등록자와 관리팀");
    await expect(takeOffFile(leader, { pay }, f.id)).rejects.toThrow("등록자와 관리팀");
    expect(await put(mgmt, pay, "영수증.png", PNG)).toHaveLength(2);
    // 받지 않는 형식은 이름을 바꿔도 거절하고 흔적을 남기지 않는다
    const n = (await keys()).length;
    await expect(put(me, pay, "견적서.pdf", Buffer.from("<html>"))).rejects.toThrow("PDF와 사진");
    expect(await keys()).toHaveLength(n);
  });

  it("승인이 나면 추가만 되고, 증빙이 바뀌면 결재 지문은 바뀌지만 저장 지문은 그대로다", async (ctx) => {
    if (!up) return ctx.skip();
    const pay = await newPay(lines[3]);
    const body = async () => verOf(await getPayment(pay), PAYMENT_BODY), save = async () => verOf(await getPayment(pay), PAYMENT_VER);
    const s0 = await save(), seen = [await body()];
    const [f] = await put(me, pay);
    seen.push(await body());
    await setFileKind(me, { pay }, f.id, "세금계산서");
    seen.push(await body());
    const two = await put(me, pay);
    seen.push(await body());
    await takeOffFile(me, { pay }, two[1].id);
    expect(await body()).toBe(seen[2]);
    expect(new Set(seen).size).toBe(4);
    expect(await save()).toBe(s0);
    await exec("UPDATE QUOTATION_PAYMENT SET REQ_MANAGER = 'Y' WHERE num = ?", [pay]);
    await expect(takeOffFile(me, { pay }, f.id)).rejects.toThrow("추가만");
    await expect(setFileKind(mgmt, { pay }, f.id, "기타")).rejects.toThrow("추가만");
    const after = await put(me, pay);
    expect(after.map((x) => x.late)).toEqual([false, true]);
    expect(await body()).not.toBe(seen[2]);
    expect(await notes(pay)).toEqual(["증빙 추가: 견적서 견적서.pdf", "증빙 종류: 견적서 견적서.pdf → 세금계산서", "증빙 추가: 견적서 견적서.pdf", "증빙 제외: 견적서 견적서.pdf", "증빙 추가(승인 뒤): 견적서 견적서.pdf"]);
  });

  it("한 건에 한도까지만 붙고, 넘친 파일은 보관함에도 남지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const pay = await newPay(lines[4]);
    for (let i = 0; i < MAX_FILES - 1; i++) await put(me, pay);
    const n = (await keys()).length;
    const r = await Promise.allSettled([put(me, pay), put(me, pay), put(me, pay)]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await filesOfPayment(pay)).toHaveLength(MAX_FILES);
    const left = await keys();
    expect(left).toHaveLength(n + 1);
    for (const k of left) expect(fs.existsSync(path.join(dir, k))).toBe(true);
  });

  it("올리는 사이 다른 기기에서 저장하면, 붙었다고 하지 않고 알린다", async (ctx) => {
    if (!up) return ctx.skip();
    const [line] = await addLines(1), t = { pro, lines: [line] };
    const n = (await keys()).length;
    let sent!: Promise<unknown>, late = false;
    await tx(async (c) => {
      await lockLines(pro, [line], c); // savePayment 와 같은 자물쇠
      sent = addFile(me, t, { name: "a.pdf", kind: "기타", data: pdf() }).then(() => null, (e: Error) => e.message).finally(() => { late = true; });
      await new Promise((r) => setTimeout(r, 400));
      expect(late).toBe(false); // 저장이 끝나기를 기다린다
      const id = (await exec("INSERT INTO QUOTATION_PAYMENT (pro_num, pay_wirteid, pay_money, tax, com_name, REQ_MANAGER, REQ_ADMIN, REQ_CEO) VALUES (?, ?, '1,100', '', '가업체', 'N', 'N', 'N')", [pro, me.neo_id], c)).insertId;
      await setPaymentLines(id, [line], c);
    }, undefined, PAYMENT_LOCK_TX);
    expect(await sent).toContain("페이먼트가 만들어졌습니다");
    expect(await keys()).toHaveLength(n);
  });

  it("올리는 사이 항목이 페이먼트로 올릴 수 없게 바뀌면(조정·업체 다름), 다시 볼 수 없는 곳에 붙이지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    for (const [set, why] of [["pay_status = '조정'", "올릴 수 없는 상태(조정)"], ["quo_company = '다른업체'", "업체명이 같은 항목끼리만"], ["quo_company = ''", "업체명이 비어 있는"]]) {
      const t = { pro, lines: await addLines(2) };
      let sent!: Promise<unknown>;
      await tx(async (c) => {
        await lockLines(pro, t.lines, c);
        sent = addFile(me, t, { name: "a.pdf", kind: "기타", data: pdf() }).then(() => "붙음", (e: Error) => e.message);
        await new Promise((r) => setTimeout(r, 300));
        await exec(`UPDATE QUOTATION_LINE SET ${set} WHERE num = ?`, [t.lines[0]], c);
      }, undefined, PAYMENT_LOCK_TX);
      expect(await sent).toContain(why);
      expect(await filesOfDraft(me, pro, t.lines)).toEqual([]);
    }
  });

  it("한 페이먼트에 담을 수 없이 많은 항목 묶음에는 저장할 수 없으므로 첨부도 받지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const t = { pro, lines: await addLines(256 / 2) };
    await expect(addFile(me, t, { name: "a.pdf", kind: "기타", data: pdf() })).rejects.toThrow("너무 많습니다");
  });

  it("저장 전 파일도 여러 기기에서 함께 올려 한도를 넘지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const t = { pro, lines: await addLines(2) };
    const put1 = () => addFile(me, t, { name: "a.pdf", kind: "기타", data: pdf() });
    for (let i = 0; i < MAX_DRAFT_FILES - 1; i++) await put1();
    const r = await Promise.allSettled([put1(), put1(), put1()]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await filesOfDraft(me, pro, t.lines)).toHaveLength(MAX_DRAFT_FILES);
  });

  it("전환하면 저장 전 파일은 끊겨, 같은 번호의 다른 항목에 붙지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const t = { pro, lines: await addLines(1) };
    const [f] = await addFile(me, t, { name: "a.pdf", kind: "기타", data: pdf() });
    const w = CUTOVER_WIPE.find((x) => x.table === "app_file")!;
    await expect(tx(async (c) => {
      await exec(wipeSql(w), [], c);
      expect(await filesOfDraft(me, pro, t.lines, c)).toEqual([]);
      expect(await attachDrafts(me, pro, t.lines, 1, c)).toMatchObject({ n: 0 });
      // 파일 기록은 남아 떨어진 파일로 정리된다
      expect(await one("SELECT unlinked_at IS NOT NULL u FROM app_file WHERE id = ?", [f.id], c)).toMatchObject({ u: 1 });
      throw new Error("되돌림"); // 로컬 DB 의 다른 저장 전 파일은 건드리지 않는다
    })).rejects.toThrow("되돌림");
  });

  it("페이먼트를 지우면 며칠 뒤 파일도 지우고, 보관 기간이 지나면 내용만 지운다", async (ctx) => {
    if (!up) return ctx.skip();
    const pay = await newPay(lines[2]), keep = await newPay(lines[2]);
    const [gone] = await put(me, pay), [old] = await put(me, keep);
    const keyOf = async (id: number) => (await one<{ obj_key: string }>("SELECT obj_key FROM app_file WHERE id = ?", [id]))!.obj_key;
    const a = await keyOf(gone.id), b = await keyOf(old.id);
    expect(await delPay(pay, mgmt)).not.toBeNull();
    await pruneFiles(); // 떨어진 때를 적어 둔다
    expect(await openFile(a)).not.toBeNull();
    const seen = verOf((await getPayment(keep))!, PAYMENT_BODY);
    const row = await one<{ u: string | null }>("SELECT unlinked_at u FROM app_file WHERE id = ?", [gone.id]);
    expect(row!.u).not.toBeNull();
    await exec(`UPDATE app_file SET unlinked_at = DATE_SUB(unlinked_at, INTERVAL ${UNLINKED_KEEP_DAYS + 1} DAY) WHERE id = ?`, [gone.id]);
    await exec(`UPDATE app_file SET uploaded_at = DATE_SUB(uploaded_at, INTERVAL ${FILE_KEEP_YEARS} YEAR) WHERE id = ?`, [old.id]);
    expect(await pruneFiles()).toBe(2);
    expect(await openFile(a)).toBeNull();
    expect(await openFile(b)).toBeNull();
    expect(verOf((await getPayment(keep))!, PAYMENT_BODY)).not.toBe(seen); // 내용이 지워진 증빙을 본 것으로 치고 승인하지 않는다
    // 버킷에서 되살릴 수 있는 동안은 줄을 남긴다
    expect(await col(gone.id, "last_pay")).toBe(pay);
    await exec(`UPDATE app_file SET wiped_at = DATE_SUB(wiped_at, INTERVAL ${RESTORE_DAYS} DAY) WHERE id IN (?,?)`, [gone.id, old.id]);
    // 닫을 때와 내용을 지웠을 때를 따로 적는다: 그 사이에 멈추면 아직 지우지 않은 것을 지웠다고 남기지 않는다
    for (const [n, why] of [[pay, "떨어진 지 35일이 지난 증빙의 열람 종료"], [keep, "보관 기간(7년)이 지난 증빙의 열람 종료"]] as const) {
      expect((await notes(n)).at(-2)).toContain(why);
      expect((await notes(n)).at(-1)).toContain("증빙의 내용을 삭제함: 견적서 견적서.pdf");
    }
    expect((await filesOfPayment(keep))[0]).toMatchObject({ id: old.id, gone: true });
    await expect(visibleFile(me, old.id)).rejects.toThrow("보관 기간");
    expect(await pruneFiles()).toBe(0);
    expect(await col(gone.id, "id")).toBeUndefined();
    expect(await col(old.id, "id")).toBe(old.id); // 붙어 있는 것은 이름을 남긴다
    await expect(setFileKind(me, { pay: keep }, old.id, "기타")).rejects.toThrow("보관 기간");
    expect(await takeOffFile(me, { pay: keep }, old.id)).toEqual([]); // 내용이 없는 파일도 제외할 수 있다
  });

  it("화면이 부르는 정리는 끝까지 기다리고, 서버마다 30분에 한 번만 한다", async (ctx) => {
    if (!up) return ctx.skip();
    const pay = await newPay(lines[3]);
    const [a] = await put(me, pay);
    const old = (id: number) => exec(`UPDATE app_file SET uploaded_at = DATE_SUB(uploaded_at, INTERVAL ${FILE_KEEP_YEARS} YEAR) WHERE id = ?`, [id]);
    await old(a.id);
    // 화면만 연 직원을 「최근 저장한 사람」으로 적지 않는다: 적으면 전환 예약이 막힌다
    await exec("DELETE FROM app_saver WHERE actor_id = ?", [me.neo_id]);
    const t = Date.now();
    const route = fs.readFileSync(path.join(__dirname, "../src/app/(app)/files/prune/route.ts"), "utf8");
    expect(route).not.toMatch(/\b(change|reply|run)\(/);
    expect(await as(me, () => pruneSoon(t))).toBe(true);
    expect(await one("SELECT 1 x FROM app_saver WHERE actor_id = ?", [me.neo_id])).toBeUndefined();
    expect(await one("SELECT 1 x FROM app_save_running")).toBeUndefined();
    expect(await col(a.id, "wiped_at")).not.toBeNull(); // 돌아왔을 때 이미 지워져 있다
    const b = (await put(me, pay, "b.pdf"))[1];
    await old(b.id);
    expect(await pruneSoon(t + 29 * 60_000)).toBe(false);
    expect(await col(b.id, "wiped_at")).toBeNull();
    // 아직 정리 차례가 오지 않아도 기간이 지났으면 열지 않고, 한 번에 받기에도 담지 않는다. 목록·지문·종류 바꾸기도 같은 규칙이다
    expect((await filesOfPayment(pay)).map((f) => f.gone)).toEqual([true, true]);
    await expect(setFileKind(me, { pay }, b.id, "견적서")).rejects.toThrow("보관 기간");
    const mark = async () => [(await getPayment(pay))!.body_files, filesSeen(await filesOfPayment(pay))];
    const before = await mark();
    await expect(visibleFile(me, b.id)).rejects.toThrow("보관 기간");
    expect((await projectFiles(me, (await getProject(pro))!)).find((x) => x.name === "b.pdf" && x.pay === pay)?.gone).toBe(true);
    expect(await pruneSoon(t + 30 * 60_000)).toBe(true);
    expect(await col(b.id, "wiped_at")).not.toBeNull();
    expect(await mark()).toEqual(before); // 이미 「열 수 없음」으로 보였으니 지워도 본 것과 같다
    expect(await delPay(pay, mgmt, before[1]!)).not.toBeNull();
  });

  it("열 수 없는 파일인지는 goneSql 한 곳에서 정한다", () => {
    const src = (f: string) => fs.readFileSync(path.join(__dirname, "../src", f), "utf8");
    expect(src("lib/repo/payments.ts")).not.toContain("purged_at");
    expect(src("lib/paymentTables.ts").match(/purged_at IS NOT NULL/g)).toHaveLength(1);
    expect(src("lib/repo/paymentFiles.ts")).not.toMatch(/gone: !!f\.purged_at|if \(f\.purged_at\)/);
  });

  it("승인과 겹치지 않게 페이먼트를 잠근 뒤 지우고, 못 지운 파일이 다른 파일을 막지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const pay = await newPay(lines[3]);
    const [a] = await put(me, pay), b = (await put(me, pay, "b.pdf"))[1];
    await exec(`UPDATE app_file SET uploaded_at = DATE_SUB(uploaded_at, INTERVAL ${FILE_KEEP_YEARS} YEAR) WHERE id IN (?,?)`, [a.id, b.id]);
    const keyOf = async (id: number) => (await one<{ obj_key: string | null }>("SELECT obj_key FROM app_file WHERE id = ?", [id]))!.obj_key;
    const ka = (await keyOf(a.id))!, kb = (await keyOf(b.id))!;
    // 지울 수 없는 파일: 같은 이름의 폴더
    fs.rmSync(path.join(dir, ka)); fs.mkdirSync(path.join(dir, ka));
    let done = false, run!: Promise<number>;
    await tx(async (c) => {
      await lockPayment(pay, c); // 승인이 쥔 자물쇠
      run = pruneFiles().finally(() => { done = true; });
      await new Promise((r) => setTimeout(r, 400));
      expect(done).toBe(false);
      expect(fs.existsSync(path.join(dir, kb))).toBe(true); // 승인이 끝나기 전에는 지우지 않는다
    }, undefined, PAYMENT_LOCK_TX);
    expect(await run).toBe(1);
    expect(await col(a.id, "wiped_at")).toBeNull(); // 남아서 다음에 다시 한다. 그래도 열 수는 없다
    expect(await col(b.id, "wiped_at")).not.toBeNull();
    expect((await filesOfPayment(pay)).map((x) => x.gone)).toEqual([true, true]);
    fs.rmSync(path.join(dir, ka), { recursive: true });
    expect(await pruneFiles()).toBe(0); // 방금 실패한 것은 조금 뒤에 다시 한다
    await exec("UPDATE app_file SET purged_at = DATE_SUB(purged_at, INTERVAL 11 MINUTE) WHERE id = ?", [a.id]);
    expect(await pruneFiles()).toBe(1);
    expect(await col(a.id, "wiped_at")).not.toBeNull();
  });

  it("같은 올리기 번호로 다시 보내도 한 번만 붙는다", async (ctx) => {
    if (!up) return ctx.skip();
    const [line, l2] = await addLines(2), pay = await newPay(line), token = randomUUID();
    const send = (t: Parameters<typeof addFile>[1] = { pay }, no = token) => addFile(me, t, { name: "a.pdf", kind: "기타", data: pdf(), token: no });
    // 거의 함께 온 둘: 하나는 붙고, 하나는 기다리라고 하거나 이미 붙은 목록을 받는다
    const both = await Promise.allSettled([send(), send()]);
    for (const r of both) if (r.status === "rejected") expect(r.reason).toBeInstanceOf(BusyError);
    const [f] = await send();
    expect(await filesOfPayment(pay)).toHaveLength(1);
    // 한도가 찬 뒤에 다시 보내도 「이미 붙음」이다
    for (let i = 1; i < MAX_FILES; i++) await put(me, pay);
    expect(await send()).toHaveLength(MAX_FILES);
    // 제외한 뒤에는 답을 못 받은 화면이 같은 번호로 다시 보내도 되붙지 않고, 되물은 뒤 새 번호로만 붙는다. 다른 사람이 제외해도 같다
    await takeOffFile(mgmt, { pay }, f.id);
    await expect(send()).rejects.toThrow("제외한 파일");
    expect(await send(undefined, randomUUID())).toHaveLength(MAX_FILES);
    // 처리하다 멈춘 것: 잠깐은 기다리라고 하고, 오래되면 새로 받는다
    const dead = randomUUID(), t = { pro, lines: [l2] };
    const id = (await exec("INSERT INTO app_file (obj_key, name, mime, bytes, crc32, kind, token, by_no, by_id, uploaded_at, unlinked_at) VALUES (?, 'a.pdf', 'application/pdf', 1, 1, '기타', ?, ?, ?, ?, ?)", [`pay/2026/${randomUUID()}`, dead, me.neo_no, me.neo_id, nowKst(), nowKst()])).insertId;
    await expect(send(t, dead)).rejects.toThrow("아직 처리하고");
    await exec("UPDATE app_file SET uploaded_at = DATE_SUB(uploaded_at, INTERVAL 5 MINUTE) WHERE id = ?", [id]);
    expect(await send(t, dead)).toHaveLength(1);
    expect(await col(id, "purged_at")).not.toBeNull();
  });

  it("같은 아이디로 다시 등록한 다른 직원은 앞 직원이 저장 전에 올려 둔 증빙을 이어받지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const [l1] = await addLines(1), t = { pro, lines: [l1] }, token = randomUUID();
    const again = who(me.neo_id, "기획1팀");
    const [f] = await addFile(me, t, { name: "a.pdf", kind: "기타", data: pdf(), token });
    expect(await filesOfDraft(again, pro, [l1])).toEqual([]);
    await expect(visibleFile(again, f.id)).rejects.toThrow("찾을 수 없습니다");
    expect(await takeOffFile(again, t, f.id)).toEqual([]);
    expect((await filesOfDraft(me, pro, [l1])).map((x) => x.id)).toEqual([f.id]);
    expect(await addFile(again, t, { name: "b.pdf", kind: "기타", data: pdf(), token })).toHaveLength(1);
    const pay = await newPay(l1);
    await tx(async (c) => expect(await attachDrafts(again, pro, [l1], pay, c)).toMatchObject({ n: 1, others: expect.stringContaining("1개") }));
    expect((await filesOfPayment(pay)).map((x) => x.name)).toEqual(["b.pdf"]);
  });

  it("취소한 올리기는 먼저 왔든 나중에 왔든 붙지 않고, 이미 붙은 것은 그대로 둔다", async (ctx) => {
    if (!up) return ctx.skip();
    const [l1] = await addLines(1), pay = await newPay(l1);
    const send = (token: string) => addFile(me, { pay }, { name: "a.pdf", kind: "기타", data: pdf(), token });
    // 취소가 먼저
    const early = randomUUID();
    expect(await cancelUpload(me, early)).toBe(false);
    expect(await cancelUpload(me, early)).toBe(false);
    await expect(send(early)).rejects.toThrow("취소하거나 제외한 파일");
    // 서버가 내용까지 받고 붙이려는 순간(페이먼트 자물쇠를 기다리는 중)에 취소
    const mid = randomUUID();
    let run!: Promise<unknown>;
    await tx(async (c) => {
      await lockPayment(pay, c);
      run = send(mid).then(() => "붙음", (e: Error) => e.name);
      await new Promise((r) => setTimeout(r, 400));
      await cancelUpload(me, mid);
    }, undefined, PAYMENT_LOCK_TX);
    expect(await run).not.toBe("붙음");
    expect(await filesOfPayment(pay)).toEqual([]);
    expect(await one("SELECT purged_at IS NOT NULL p, wiped_at IS NOT NULL w FROM app_file WHERE token = ?", [mid])).toEqual({ p: 1, w: 1 });
    await expect(send(mid)).rejects.toThrow("취소하거나 제외한 파일");
    // 이미 붙은 뒤
    const done = randomUUID();
    await send(done);
    expect(await cancelUpload(me, done)).toBe(true);
    expect((await filesOfPayment(pay)).map((x) => x.gone)).toEqual([false]);
    // 다른 사람의 번호는 건드리지 않는다
    await cancelUpload(team, done);
    expect(await filesOfPayment(pay)).toHaveLength(1);
  });

  it("올리기 번호의 상태마다 다시 올리기와 취소가 정해진 대로 된다(uploadOf 의 표)", async (ctx) => {
    if (!up) return ctx.skip();
    type Case = [state: string, again: string, cancel: boolean, after: string];
    const cases: Case[] = [
      ["없음", "받음", false, "닫힘"],
      ["형식이 틀려 거절됨", "받음", false, "닫힘"],
      ["받는 중", BusyError.name, false, "닫힘"],
      ["받다 멈춤", "받음", false, "닫힘"],
      ["저장 전 칸", "그대로", true, "붙음"],
      ["저장 전 칸에서 제외", "ClosedAsk", false, "닫힘"],
      ["페이먼트", "그대로", true, "붙음"],
      ["다른 페이먼트", "FormError", true, "붙음"],
      ["보관 기간 지남", "그대로", true, "붙음"],
      ["페이먼트에서 제외", "ClosedAsk", false, "닫힘"],
      ["페이먼트 삭제됨", "FormError", false, "남음"],
      ["취소함", "ClosedAsk", false, "닫힘"],
    ];
    const setUp = async (state: string) => {
      const [l1] = await addLines(1), token = randomUUID(), draft = state.startsWith("저장 전");
      const t = draft ? { pro, lines: [l1] } : { pay: await newPay(l1) };
      const send = (to: Parameters<typeof addFile>[1] = t) => addFile(me, to, { name: "a.pdf", kind: "기타", data: pdf(), token });
      const raw = (min: number) => exec("INSERT INTO app_file (obj_key, name, mime, bytes, crc32, kind, token, by_no, by_id, uploaded_at, unlinked_at) VALUES (?, 'a.pdf', 'application/pdf', 1, 1, '기타', ?, ?, ?, DATE_SUB(?, INTERVAL ? MINUTE), ?)", [`pay/2026/${randomUUID()}`, token, me.neo_no, me.neo_id, nowKst(), min, nowKst()]);
      if (state === "형식이 틀려 거절됨") await expect(addFile(me, t, { name: "a.txt", kind: "기타", data: Buffer.from("x"), token })).rejects.toThrow();
      else if (state === "받는 중") await raw(0);
      else if (state === "받다 멈춤") await raw(5);
      else if (state === "취소함") await cancelUpload(me, token);
      else if (state === "다른 페이먼트" || state === "페이먼트 삭제됨") {
        const other = await newPay((await addLines(1))[0]);
        await send({ pay: other });
        if (state === "페이먼트 삭제됨") await delPay(other, mgmt);
      } else if (state !== "없음") {
        const [f] = await send();
        if (state.endsWith("제외")) await takeOffFile(me, t, f.id);
        if (state === "보관 기간 지남") await exec("UPDATE app_file SET purged_at = ? WHERE id = ?", [nowKst(), f.id]);
      }
      const count = async () => ("pay" in t ? await filesOfPayment(t.pay!) : await filesOfDraft(me, pro, [l1])).length;
      return { token, send, count };
    };
    for (const [state, again, cancel, after] of cases) {
      const a = await setUp(state), n = await a.count();
      const got = await a.send().then(async (l) => (l.length > n ? "받음" : "그대로"), (e: Error) => e.constructor.name);
      expect([state, got]).toEqual([state, again]);
      expect([state, await a.count()]).toEqual([state, again === "받음" ? n + 1 : n]);
      const b = await setUp(state), m = await b.count();
      expect([state, await cancelUpload(me, b.token)]).toEqual([state, cancel]);
      const f = await one<{ p: number; l: number | null; d: string | null }>("SELECT F.purged_at IS NOT NULL p, L.pay_num l, F.draft_key d FROM app_file F LEFT JOIN app_payment_file L ON L.file_id = F.id WHERE F.token = ?", [b.token]);
      expect([state, f!.l || f!.d ? "붙음" : Number(f!.p) ? "닫힘" : "남음"]).toEqual([state, after]);
      // 취소한 뒤에는 뒤늦게 온 올리기가 늘리지 못한다
      await Promise.allSettled([b.send()]);
      expect([state, await b.count()]).toEqual([state, m]);
    }
  }, 60_000);

  it("오래 걸린 올리기가 끝나는 순간 다시 올려도 이미 붙은 저장 전 파일을 닫지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const [l1] = await addLines(1), t = { pro, lines: [l1] }, token = randomUUID();
    const id = (await exec("INSERT INTO app_file (obj_key, name, mime, bytes, crc32, kind, token, by_no, by_id, uploaded_at, unlinked_at) VALUES (?, 'a.pdf', 'application/pdf', 1, 1, '기타', ?, ?, ?, DATE_SUB(?, INTERVAL 5 MINUTE), ?)", [`pay/2026/${randomUUID()}`, token, me.neo_no, me.neo_id, nowKst(), nowKst()])).insertId;
    let run!: Promise<{ id: number }[]>;
    await tx(async (c) => {
      // 첫 올리기가 붙이는 중(아직 확정 전)
      await exec("UPDATE app_file SET draft_key = ? WHERE id = ?", [draftKey(pro, [l1]), id], c);
      run = addFile(me, t, { name: "a.pdf", kind: "기타", data: pdf(), token });
      await new Promise((r) => setTimeout(r, 400));
    }, undefined, PAYMENT_LOCK_TX);
    expect((await run).map((x) => x.id)).toEqual([id]);
    expect(await col(id, "purged_at")).toBeNull();
  });

  it("지우는 사람이 본 증빙과 지금 증빙이 다르면 페이먼트를 지우지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const [l1] = await addLines(1), pay = await newPay(l1);
    const body = async () => (await getPayment(pay))!.body_files!;
    const none = await body();
    await put(me, pay);
    await expect(delPay(pay, mgmt, none)).rejects.toThrow("증빙이 바뀌어");
    await expect(delPay(pay, mgmt, "0:")).rejects.toThrow("증빙이 바뀌어");
    await expect(delPay(pay, mgmt, "")).rejects.toThrow("증빙이 바뀌어");
    const seen = filesSeen(await filesOfPayment(pay)), listed = await body();
    await put(me, pay, "b.pdf");
    await expect(delPay(pay, mgmt, seen)).rejects.toThrow("증빙이 바뀌어");
    await expect(delPay(pay, mgmt, listed)).rejects.toThrow("증빙이 바뀌어");
    expect(await delPay(pay, mgmt, filesSeen(await filesOfPayment(pay)))).not.toBeNull();
    const [l2] = await addLines(1), pay2 = await newPay(l2);
    await put(me, pay2);
    expect(await delPay(pay2, mgmt, (await getPayment(pay2))!.body_files!)).not.toBeNull();
  });

  it("운영 안내서의 「다시 붙이기」 문장대로 하면 새 페이먼트의 증빙으로 온전히 돌아온다", async (ctx) => {
    if (!up) return ctx.skip();
    const [l1, l2] = await addLines(2), old = await newPay(l1);
    const [f] = await put(me, old);
    await delPay(old, mgmt);
    await exec("UPDATE app_file SET purged_at = ?, wiped_at = ? WHERE id = ?", [nowKst(), nowKst(), f.id]);
    const pay = await newPay(l2);
    const sql = /START TRANSACTION;([\s\S]*?)```/.exec(fs.readFileSync("docs/operations.md", "utf8"))![1].replaceAll("<P.NO>", String(pay)).replaceAll("<id>", String(f.id));
    // 안내서대로 확인하는 문장은 한 줄이 나오고, 바꾸는 문장은 한 줄만 바꾼다
    await tx(async (c) => {
      for (const q of sql.split(";").map((x) => x.trim()).filter(Boolean)) {
        if (q.startsWith("SELECT")) expect(await rows(q, [], c)).toHaveLength(1);
        else expect((await exec(q, [], c)).affectedRows).toBe(1);
      }
    });
    expect(await filesOfPayment(pay)).toMatchObject([{ id: f.id, gone: false, late: false }]);
    expect(await one("SELECT last_pay, pro_num, unlinked_at, purged_at, wiped_at FROM app_file WHERE id = ?", [f.id])).toEqual({ last_pay: pay, pro_num: pro, unlinked_at: null, purged_at: null, wiped_at: null });
  });

  it("화면을 연 뒤 승인이 났으면 묻기 전에는 붙이지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const [l1] = await addLines(1), pay = await newPay(l1);
    await put(me, pay, "a.pdf", pdf(), false);
    await exec("UPDATE QUOTATION_PAYMENT SET PAY_STATUS = 'Y', REQ_MANAGER = 'Y' WHERE num = ?", [pay]);
    await expect(put(me, pay, "b.pdf", pdf(), false)).rejects.toBeInstanceOf(LateAsk);
    expect(await filesOfPayment(pay)).toHaveLength(1);
    expect((await put(me, pay, "b.pdf")).map((x) => x.late)).toEqual([false, true]);
  });

  it("이미 제외된 것을 또 제외하면 지금 목록을, 다른 곳으로 옮겨 간 파일은 알림을 받는다", async (ctx) => {
    if (!up) return ctx.skip();
    const [l1, l2] = await addLines(2), pay = await newPay(l1), t = { pro, lines: [l2] };
    const [a] = await put(me, pay), b = (await put(me, pay, "영수증.pdf"))[1];
    const n = (await notes(pay)).length;
    await takeOffFile(me, { pay }, a.id);
    expect((await takeOffFile(me, { pay }, a.id)).map((x) => x.id)).toEqual([b.id]);
    await setFileKind(me, { pay }, b.id, "영수증"); // 같은 종류
    expect(await notes(pay)).toHaveLength(n + 1);
    await expect(setFileKind(me, { pay }, a.id, "기타")).rejects.toThrow("찾을 수 없습니다");
    // 저장 전에 올린 것이 다른 기기에서 저장되어 페이먼트에 붙었다
    const [d] = await addFile(me, t, { name: "a.pdf", kind: "기타", data: pdf() });
    await addFile(team, t, { name: "b.pdf", kind: "기타", data: pdf() });
    const made = await newPay(l2);
    expect(await tx((c) => attachDrafts(me, pro, t.lines, made, c))).toEqual({ n: 1, others: `${team.neo_name} 님이 등록한 증빙 1개` });
    await expect(takeOffFile(me, t, d.id)).rejects.toThrow("그사이 페이먼트가 저장되었습니다");
    // 남의 파일 번호를 넣어도 있는지 알 수 없다
    expect(await takeOffFile(other, { pro, lines: [l1] }, b.id)).toEqual([]);
    expect((await filesOfPayment(pay)).map((x) => x.id)).toEqual([b.id]);
    // 본 증빙과 다르면 저장하지 않는다
    const list = await filesOfPayment(pay);
    await checkFilesSeen(pay, filesSeen(list), pool());
    await setFileKind(me, { pay }, b.id, "기타");
    for (const seen of [filesSeen(list), ""]) await expect(checkFilesSeen(pay, seen, pool())).rejects.toThrow("증빙이 바뀌었습니다");
  });

  it("반려하면 「승인 뒤 추가」 표시가 풀리고, 삭제 기록에 증빙 이름이 남는다", async (ctx) => {
    if (!up) return ctx.skip();
    const [l] = await addLines(1), pay = await newPay(l);
    await exec("UPDATE QUOTATION_PAYMENT SET PAY_STATUS = 'Y', REQ_MANAGER = 'Y' WHERE num = ?", [pay]);
    expect((await put(me, pay))[0].late).toBe(true);
    expect(await applyPaymentAction(pay, "adminReject", mgmt, "시험", "")).not.toBeNull();
    expect((await filesOfPayment(pay))[0].late).toBe(false);
    expect(await delPay(pay, mgmt)).not.toBeNull();
    expect(await deletedNames(pay)).toBe("견적서 견적서.pdf");
  });

  it("반려 뒤 증빙만 바꿔도 「반려 뒤 바뀐 것」에 나온다. 증빙을 적지 않은 예전 사본이면 견주지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const [l] = await addLines(1), pay = await newPay(l);
    const [a] = await put(me, pay);
    const [, b] = await put(me, pay, "영수증.pdf");
    await exec("UPDATE QUOTATION_PAYMENT SET PAY_STATUS = 'Y', REQ_MANAGER = 'Y' WHERE num = ?", [pay]);
    expect(await applyPaymentAction(pay, "adminReject", mgmt, "시험", "")).not.toBeNull();
    const now = async () => (await readPayment(pay))!.changed;
    expect(await now()).toEqual([]);
    await takeOffFile(me, { pay }, a.id);
    await setFileKind(me, { pay }, b.id, "계약서");
    const c = (await put(me, pay, "통장.pdf")).at(-1)!;
    expect(await now()).toEqual([
      { label: `증빙 (파일 ${a.id}번)`, before: "견적서 견적서.pdf", after: "제외됨" },
      { label: `증빙 (파일 ${b.id}번)`, before: "영수증 영수증.pdf", after: "계약서 영수증.pdf" },
      { label: `증빙 (파일 ${c.id}번)`, before: "", after: "통장 사본 통장.pdf" },
    ]);
    await exec("UPDATE app_payment_reject SET snap = JSON_REMOVE(snap, '$.files') WHERE pay_num = ?", [pay]);
    expect(await now()).toEqual([]);
  });

  it("붙지 못한 파일을 치우는 것은 저장으로 세지 않는다: 답이 「저장했습니다. 다만…」으로 바뀌지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const pay = await newPay(lines[2]);
    let saved: unknown = "all";
    await as(me, async () => {
      await expect(addFile(me, { pay }, { name: "a.pdf", kind: "기타", data: pdf(), token: randomUUID() })).resolves.toHaveLength(1);
      expect(savedState()).toBe("all");
    });
    await exec("UPDATE QUOTATION_PAYMENT SET PAY_STATUS = 'Y', REQ_MANAGER = 'Y' WHERE num = ?", [pay]);
    await as(me, async () => {
      await expect(put(me, pay, "b.pdf", pdf(), false)).rejects.toBeInstanceOf(LateAsk);
      saved = savedState();
    });
    expect(saved).toBeUndefined();
  });

  it("전환 뒤 연결 제약(페이먼트와 함께 지워짐)이 걸려 있어도 삭제 기록에 증빙 이름과 떨어진 때가 남는다", async (ctx) => {
    if (!up) return ctx.skip();
    const [l] = await addLines(1), pay = await newPay(l);
    const [f] = await put(me, pay);
    const rule = CUTOVER_CONSTRAINTS.find((r) => r.kind === "fk" && r.table === "app_payment_file")!;
    const had = !!(await one("SELECT 1 x FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_payment_file' AND CONSTRAINT_NAME = ?", [rule.name]));
    if (!had) {
      await exec("DELETE FROM app_payment_file WHERE pay_num NOT IN (SELECT num FROM QUOTATION_PAYMENT)");
      await exec(`ALTER TABLE app_payment_file ADD CONSTRAINT \`${rule.name}\` FOREIGN KEY (pay_num) REFERENCES QUOTATION_PAYMENT (num) ON DELETE CASCADE`);
    }
    try {
      expect(await delPay(pay, mgmt)).not.toBeNull();
      expect(await deletedNames(pay)).toBe("견적서 견적서.pdf");
      expect(await col(f.id, "unlinked_at")).toBeTruthy();
    } finally {
      if (!had) await exec(`ALTER TABLE app_payment_file DROP FOREIGN KEY \`${rule.name}\``);
    }
  });

  it("전환하면 시험 기간의 증빙을 떼고 옛 P.NO도 지워, 같은 번호를 새로 받은 페이먼트에 증빙도 기록도 붙지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const [l, l2, l3] = await addLines(3), pay = await newPay(l), other = await newPay(l3);
    const [f] = await put(me, pay), [d] = await addFile(me, { pro, lines: [l2] }, { name: "b.pdf", kind: "기타", data: pdf() }), [stay] = await put(me, other);
    // 아주 옛날에 올린 것으로 두고 그때까지만 떼어, 로컬 DB 의 다른 자료를 건드리지 않는다
    await exec("UPDATE app_file SET uploaded_at = '1990-01-01 00:00:00' WHERE id IN (?,?)", [f.id, d.id]);
    const kept = (await notes(pay)).length;
    expect(await dropCutoverFiles("1990-01-02 00:00:00")).toBe(2);
    expect(await filesOfPayment(pay)).toEqual([]);
    for (const id of [f.id, d.id]) {
      expect(await one("SELECT last_pay, draft_key, pro_num FROM app_file WHERE id = ?", [id])).toEqual({ last_pay: null, draft_key: null, pro_num: 0 });
      expect(await col(id, "unlinked_at")).toBeTruthy();
    }
    expect((await filesOfPayment(other)).map((x) => x.id)).toEqual([stay.id]);
    // 기록에는 번호를 글로만 적는다
    expect(await notes(pay)).toHaveLength(kept);
    const said = (await rows<{ detail: string }>("SELECT detail FROM app_audit_log WHERE actor_id = 'system' AND target_num IS NULL ORDER BY id DESC LIMIT 2")).map((r) => JSON.parse(r.detail).note);
    expect(said).toEqual(expect.arrayContaining([`전환으로 시험 기간의 P.NO ${pay}에 첨부한 증빙 1개가 떨어짐`, "전환으로 저장하지 않은 페이먼트의 증빙 1개가 떨어짐"]));
    await exec("DELETE FROM app_audit_log WHERE actor_id = 'system' AND target_num IS NULL ORDER BY id DESC LIMIT 2");
    expect(await dropCutoverFiles("1990-01-02 00:00:00")).toBe(0);
  });

  it("전환이 끝나지 않은 DB에서는 배포가 증빙을 떼지 않는다", async (ctx) => {
    if (!up || (await getCutover())?.status === "done") return ctx.skip();
    const [l] = await addLines(1), pay = await newPay(l);
    await put(me, pay);
    expect(await dropLeftFiles()).toBe(0);
    expect(await filesOfPayment(pay)).toHaveLength(1);
  });

  it("같은 페이먼트에 내용이 같은 파일은 한 번만 붙고, 다른 페이먼트에는 붙는다", async (ctx) => {
    if (!up) return ctx.skip();
    const [l1, l2] = await addLines(2), pay = await newPay(l1), other = await newPay(l2), data = pdf();
    await put(me, pay, "계산서.pdf", data);
    await expect(put(me, pay, "이름만 다름.pdf", data)).rejects.toBeInstanceOf(SameFile);
    expect(await filesOfPayment(pay)).toHaveLength(1);
    expect(await put(me, other, "계산서.pdf", data)).toHaveLength(1);
    // 거의 함께 와도 하나만 붙는다
    const again = pdf(), two = await Promise.allSettled([put(me, pay, "a.pdf", again), put(me, pay, "b.pdf", again)]);
    expect(two.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await filesOfPayment(pay)).toHaveLength(2);
    // 제외한 뒤에는 다시 첨부할 수 있다
    await takeOffFile(me, { pay }, (await filesOfPayment(pay))[0].id);
    expect(await put(me, pay, "계산서.pdf", data)).toHaveLength(2);
  });

  it("보관 기간이 지나 열 수 없는 증빙과 같은 파일은 다시 첨부된다. 기간은 DB 시간대 설정과 상관없이 한국 시간으로 센다", async (ctx) => {
    if (!up) return ctx.skip();
    const [l] = await addLines(1), pay = await newPay(l), data = pdf(), [f] = await put(me, pay, "a.pdf", data);
    const edge = async (sec: number) => {
      await exec(`UPDATE app_file SET uploaded_at = DATE_ADD(DATE_SUB(?, INTERVAL ${FILE_KEEP_YEARS} YEAR), INTERVAL ? SECOND) WHERE id = ?`, [nowKst(), sec, f.id]);
      const out: number[] = [];
      for (const zone of ["+00:00", "+09:00", "-05:00"])
        await tx(async (c) => {
          await exec("SET time_zone = ?", [zone], c);
          try { out.push(Number((await one<{ g: number }>(`SELECT ${goneSql("F")} g FROM app_file F WHERE id = ?`, [f.id], c))!.g)); }
          finally { await exec("SET time_zone = '+09:00'", [], c); }
        });
      return out;
    };
    expect(await edge(60)).toEqual([0, 0, 0]);
    expect(await edge(-1)).toEqual([1, 1, 1]);
    expect(await put(me, pay, "a.pdf", data)).toHaveLength(2);
  });

  it("화면을 연 뒤 업체가 바뀌었으면 앞 업체의 증빙을 붙이지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const [l1, l2] = await addLines(2), pay = await newPay(l1), party = partyOf(["가업체"]);
    const send = (t: { pay: number } | { pro: number; lines: number[] }) => addFile(me, t, { name: "a.pdf", kind: "기타", data: pdf(), party });
    expect(await send({ pay })).toHaveLength(1);
    expect(await send({ pro, lines: [l2] })).toHaveLength(1);
    await exec("UPDATE QUOTATION_PAYMENT SET com_name = '나업체' WHERE num = ?", [pay]);
    await exec("UPDATE QUOTATION_LINE SET quo_company = '나업체' WHERE num = ?", [l2]);
    await expect(send({ pay })).rejects.toThrow("업체가 바뀌어");
    await expect(send({ pro, lines: [l2] })).rejects.toThrow("업체가 바뀌어");
    expect(await filesOfPayment(pay)).toHaveLength(1);
  });

  it("다른 사람이 먼저 바꾼 종류는 말없이 덮지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const [l] = await addLines(1), pay = await newPay(l), [f] = await put(me, pay);
    await setFileKind(me, { pay }, f.id, "세금계산서", "견적서");
    await expect(setFileKind(me, { pay }, f.id, "기타", "견적서")).rejects.toThrow("세금계산서");
    await expect(takeOffFile(me, { pay }, f.id, "견적서")).rejects.toThrow("세금계산서");
    expect(await filesOfPayment(pay)).toMatchObject([{ id: f.id, kind: "세금계산서" }]);
  });

  it("변경 기록에는 파일 이름 속 계좌번호를 가려 적는다", async (ctx) => {
    if (!up) return ctx.skip();
    const [l] = await addLines(1), pay = await newPay(l);
    await put(me, pay, "신한_110-123-456789_통장.pdf");
    const said = (await notes(pay)).at(-1)!;
    expect(said).toContain("6789_통장.pdf");
    expect(said).not.toContain("110-123");
    await delPay(pay, mgmt);
    expect(await deletedNames(pay)).not.toContain("110-123");
  });

  it("내용을 지우는 사이 다시 붙인 파일은 「지움」으로 적지 않고, 못 지운 파일은 다음에 다시 한다", async (ctx) => {
    if (!up) return ctx.skip();
    const [l] = await addLines(1), pay = await newPay(l), [f] = await put(me, pay);
    await exec("UPDATE app_file SET purged_at = DATE_SUB(?, INTERVAL 1 HOUR) WHERE id = ?", [nowKst(), f.id]);
    removing.hook = async () => { throw new Error("버킷 멈춤"); };
    try {
      expect(await pruneFiles()).toBe(0);
      expect(await col(f.id, "wiped_at")).toBeNull();
      await exec("UPDATE app_file SET purged_at = DATE_SUB(?, INTERVAL 1 HOUR) WHERE id = ?", [nowKst(), f.id]);
      removing.hook = async () => { await exec("UPDATE app_file SET purged_at = NULL WHERE id = ?", [f.id]); };
      expect(await pruneFiles()).toBe(0);
      expect(await one("SELECT purged_at, wiped_at FROM app_file WHERE id = ?", [f.id])).toEqual({ purged_at: null, wiped_at: null });
      expect((await notes(pay)).some((x) => x?.includes("내용을 삭제함"))).toBe(false);
    } finally {
      removing.hook = null;
    }
  });

  it("가져오기로 페이먼트가 없어져 떨어진 증빙도 기록에 남는다", async (ctx) => {
    if (!up) return ctx.skip();
    const [l] = await addLines(1), pay = await newPay(l);
    await put(me, pay);
    await exec("DELETE FROM QUOTATION_PAYMENT WHERE num = ?", [pay]);
    await exec("DELETE FROM app_payment_file WHERE pay_num = ?", [pay]);
    await pruneFiles();
    await pruneFiles();
    const got = (await notes(pay)).filter((x) => x?.includes("떨어졌습니다"));
    expect(got).toHaveLength(1);
    // 앱이 치운 것은 저장이 아니고, 페이먼트를 삭제한 것도 아니다
    expect(await one("SELECT action FROM app_audit_log WHERE target_num = ? AND actor_id = 'system'", [pay])).toEqual({ action: "증빙 정리" });
    expect((await lastEdit("payment", pay))?.what).not.toMatch(/정리|삭제/);
    await exec("DELETE FROM app_audit_log WHERE target_num = ? AND actor_id = 'system'", [pay]);
  });

  it("운영처럼 버킷에 두고, 버킷이 안 되면 붙지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const gcp = await startFakeGcp();
    Object.assign(process.env, { FILE_BUCKET: "files", STORAGE_BASE: gcp.url, GCP_TOKEN: "t" });
    try {
      const pay = await newPay(lines[2]);
      const data = pdf(), [f] = await put(me, pay, "견적서.pdf", data);
      const key = [...gcp.objects.keys()][0];
      expect(key).toMatch(/^pay\/\d{4}\/[0-9a-f-]{36}$/);
      expect(Buffer.from(await new Response(await openFile(key)).arrayBuffer()).equals(data)).toBe(true);
      await takeOffFile(me, { pay }, f.id);
      expect(gcp.objects.size).toBe(1); // 잘못 뺀 것·되살린 DB 를 위해 며칠 남긴다
      const n = (await keys()).length;
      process.env.STORAGE_BASE = `${gcp.url}/없는곳`;
      await expect(put(me, pay)).rejects.toThrow("첨부 파일 저장 실패");
      expect(await filesOfPayment(pay)).toEqual([]);
      // 버킷이 멈춰 치우지도 못했으면 「떨어진 파일」로 남겨 나중에 정리한다(내용만 버킷에 남고 잊히지 않게)
      expect(await keys()).toHaveLength(n + 1);
      expect(await one("SELECT draft_key, unlinked_at IS NOT NULL u, purged_at IS NOT NULL p FROM app_file WHERE by_id = ? ORDER BY id DESC LIMIT 1", [me.neo_id])).toMatchObject({ draft_key: null, u: 1, p: 1 });
      delete process.env.FILE_BUCKET;
      process.env.K_SERVICE = "web";
      await expect(put(me, pay)).rejects.toThrow("준비되지 않았습니다");
    } finally {
      for (const k of ["FILE_BUCKET", "STORAGE_BASE", "GCP_TOKEN", "K_SERVICE"]) delete process.env[k];
      await gcp.close();
    }
  });
});
