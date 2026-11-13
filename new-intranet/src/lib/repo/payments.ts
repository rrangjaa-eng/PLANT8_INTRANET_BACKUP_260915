import { exec, nowKst, one, rows, tx } from "../db";
import { isMgmt, type Member } from "../roles";
import { LINE_STATUS, parseQuoNums, paymentTransition, type PaymentAction } from "../rules";
import { setLineStatus } from "./lines";
import { logApproval } from "./projects";

export type Payment = {
  num: number;
  pro_num: number;
  pay_wirteid: string | null;
  quo_num: string | null;
  com_name: string | null;
  pay_money: string | null;
  pay_name: string | null;
  pay_phone: string | null;
  pay_date: string | null;
  pay_account: string | null;
  remark: string | null;
  app_date: string | null;
  tax: string | null;
  REQ_MANAGER: string | null;
  REQ_MANAGER_ID: string | null;
  REQ_MANAGER_NAME: string | null;
  REQ_ADMIN: string | null;
  REQ_CEO: string | null;
  PAY_STATUS: string | null;
};

export const getPayment = (num: number) => one<Payment>("SELECT * FROM QUOTATION_PAYMENT WHERE num = ?", [num]);

/** 이 줄을 담은 지급요청. 옛 코드는 LIKE '%번호%'라 21이 2160에도 걸렸다. 여기서는 정확히 맞춘다. */
export async function paymentForLine(proNum: number, lineNum: number): Promise<Payment | undefined> {
  const list = await rows<Payment>(
    "SELECT * FROM QUOTATION_PAYMENT WHERE pro_num = ? AND FIND_IN_SET(?, REPLACE(quo_num, ' ', '')) > 0 ORDER BY num ASC",
    [proNum, String(lineNum)],
  );
  return list[0];
}

export async function paymentsForProject(proNum: number) {
  return rows<Payment>("SELECT * FROM QUOTATION_PAYMENT WHERE pro_num = ? ORDER BY num ASC", [proNum]);
}

export type PaymentFilter = {
  gyear?: string;
  team?: string;
  subteam?: string;
  partner?: string;
  writer?: string;
  search?: string; // 페이먼트 번호
  project?: string;
  pro_num?: string;
  confirm?: string; // K | A | Y
};

function where(f: PaymentFilter, m: Member) {
  const w = ["1=1"];
  const p: unknown[] = [];
  if (f.gyear) (w.push("YEAR(B.project_edate) = ?"), p.push(f.gyear));
  if (f.team) (w.push("B.team = ?"), p.push(f.team));
  if (f.subteam) (w.push("B.subteam = ?"), p.push(f.subteam));
  if (f.partner) (w.push("A.com_name LIKE ?"), p.push(`%${f.partner}%`));
  if (f.writer) (w.push("A.pay_wirteid = ?"), p.push(f.writer));
  if (f.search && /^\d+$/.test(f.search)) (w.push("A.num = ?"), p.push(Number(f.search)));
  if (f.project) (w.push("B.project_name LIKE ?"), p.push(`%${f.project}%`));
  if (f.pro_num && /^\d+$/.test(f.pro_num)) (w.push("A.pro_num = ?"), p.push(Number(f.pro_num)));
  if (f.confirm === "K") w.push("(A.REQ_MANAGER IS NULL OR A.REQ_MANAGER <> 'Y')");
  else if (f.confirm === "A") w.push("(A.REQ_ADMIN IS NULL OR A.REQ_ADMIN <> 'Y')");
  else if (f.confirm === "Y") w.push("(A.REQ_CEO IS NULL OR A.REQ_CEO <> 'Y')");
  if (!isMgmt(m)) {
    w.push("((B.team = ? AND B.subteam = ?) OR B.common_project = 'common')");
    p.push(m.neo_team ?? "", m.neo_subteam ?? "");
  }
  return { sql: w.join(" AND "), params: p };
}

export type PaymentRow = Payment & { project_name: string | null; project_date: string | null; writer_name: string | null };

export async function listPayments(f: PaymentFilter, m: Member, offset: number, limit: number) {
  const w = where(f, m);
  const list = await rows<PaymentRow>(
    `SELECT A.*, B.project_name, B.project_date, M.neo_name AS writer_name
     FROM QUOTATION_PAYMENT A
     LEFT JOIN fone_project B ON A.pro_num = B.pro_num
     LEFT JOIN fone_member M ON M.neo_id = A.pay_wirteid
     WHERE ${w.sql} ORDER BY A.num DESC LIMIT ?, ?`,
    [...w.params, offset, limit],
  );
  const total =
    (await one<{ n: number }>(
      `SELECT COUNT(*) n FROM QUOTATION_PAYMENT A LEFT JOIN fone_project B ON A.pro_num = B.pro_num WHERE ${w.sql}`,
      w.params,
    ))?.n ?? 0;
  return { list, total };
}

export type PaymentInput = {
  pay_money: string;
  tax: string;
  pay_name: string;
  pay_phone: string;
  pay_date: string;
  pay_account: string;
  remark: string;
};

/** 지급요청서 저장 (옛 poppaymentsubmit). 새로 만들면 줄은 '임시저장'. */
export async function savePayment(opts: {
  existing: Payment | undefined;
  proNum: number;
  lineNums: number[];
  company: string;
  input: PaymentInput;
  writer: Member;
  leaderId: string | null;
}): Promise<number> {
  const { existing, proNum, lineNums, company, input, writer, leaderId } = opts;
  return tx(async (c) => {
    if (existing) {
      await exec(
        `UPDATE QUOTATION_PAYMENT SET pay_money=?, tax=?, pay_name=?, pay_phone=?, pay_date=?, pay_account=?, remark=?, com_name=?, app_date=?
         WHERE num = ?`,
        [input.pay_money, input.tax, input.pay_name, input.pay_phone, input.pay_date, input.pay_account, input.remark, company, nowKst(), existing.num],
        c,
      );
      return existing.num;
    }
    const r = await exec(
      `INSERT INTO QUOTATION_PAYMENT (pro_num, quo_num, pay_wirteid, paywrite_name, pay_money, pay_name, pay_phone, pay_date, pay_account,
         remark, com_name, REQ_MANAGER_ID, tax, app_date, REQ_MANAGER, REQ_ADMIN, REQ_CEO)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'N','N','N')`,
      [
        proNum, lineNums.join(","), writer.neo_id, writer.neo_name, input.pay_money, input.pay_name, input.pay_phone,
        input.pay_date, input.pay_account, input.remark, company, leaderId, input.tax, nowKst(),
      ],
      c,
    );
    await setLineStatus(proNum, lineNums, LINE_STATUS.draft, c);
    return r.insertId;
  });
}

export async function requestPayment(
  p: Payment,
  t: { REQ_MANAGER: string; REQ_MANAGER_ID: string | null; REQ_ADMIN: string; REQ_CEO: string; lineStatus: string },
  actor: Member,
) {
  await tx(async (c) => {
    await exec(
      "UPDATE QUOTATION_PAYMENT SET PAY_STATUS='Y', REQ_MANAGER=?, REQ_MANAGER_ID=?, REQ_ADMIN=?, REQ_CEO=? WHERE num = ?",
      [t.REQ_MANAGER, t.REQ_MANAGER_ID, t.REQ_ADMIN, t.REQ_CEO, p.num],
      c,
    );
    if (t.REQ_MANAGER === "Y")
      await exec("UPDATE QUOTATION_PAYMENT SET REQ_MANAGER_NAME = ? WHERE num = ?", [actor.neo_name, p.num], c);
    await setLineStatus(p.pro_num, parseQuoNums(p.quo_num), t.lineStatus, c);
    await logApproval("payment", p.num, p.pro_num, "request", actor, "", c);
  });
}

export async function applyPaymentAction(p: Payment, action: Exclude<PaymentAction, "delete">, actor: Member, reason: string) {
  const t = paymentTransition(action);
  await tx(async (c) => {
    const keys = Object.keys(t.set) as (keyof typeof t.set)[];
    if (keys.length) {
      await exec(
        `UPDATE QUOTATION_PAYMENT SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE num = ?`,
        [...keys.map((k) => t.set[k]), p.num],
        c,
      );
    }
    if (action === "leaderApprove")
      await exec("UPDATE QUOTATION_PAYMENT SET REQ_MANAGER_NAME = ? WHERE num = ?", [actor.neo_name, p.num], c);
    await setLineStatus(p.pro_num, parseQuoNums(p.quo_num), t.lineStatus, c);
    await logApproval("payment", p.num, p.pro_num, action, actor, reason, c);
  });
}

export async function deletePayment(p: Payment, actor: Member) {
  await tx(async (c) => {
    await exec("DELETE FROM QUOTATION_PAYMENT WHERE num = ?", [p.num], c);
    await setLineStatus(p.pro_num, parseQuoNums(p.quo_num), LINE_STATUS.registered, c);
    await logApproval("payment", p.num, p.pro_num, "delete", actor, "", c);
  });
}

export async function logMail(paymentNum: number, to: string | null, subject: string, status: string, error = "") {
  await exec(
    "INSERT INTO app_mail_log (payment_num, to_addr, subject, status, error, created_at) VALUES (?,?,?,?,?,?)",
    [paymentNum, to, subject, status, error || null, nowKst()],
  );
}
