"use server";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { projectFor } from "@/lib/guards";
import { num, str, withMsg } from "@/lib/form";
import { lineEditable, projectLocked } from "@/lib/rules";
import { deleteLine, getLine, insertLine, updateLine, type LineInput } from "@/lib/repo/lines";
import { paymentForLine } from "@/lib/repo/payments";

function readLine(fd: FormData, withExecute: boolean): LineInput {
  return {
    cate1: num(fd, "cate1"),
    cate2: num(fd, "cate2"),
    cate1_text: str(fd, "cate1_text", 45),
    cate2_text: str(fd, "cate2_text", 200),
    price: fd.get("price"),
    qty: fd.get("qty"),
    days: fd.get("days"),
    execute: withExecute ? fd.get("execute") : 0,
    company: withExecute ? str(fd, "company", 500) : "",
    remark: str(fd, "remark", 1000),
  };
}

/** 사전 견적 줄 등록 (옛 quotation_ok): 실행가·업체 없이 견적가만 */
export async function addQuoteLine(fd: FormData) {
  const me = await requireUser();
  const p = await projectFor(me, num(fd, "pro_num"));
  const back = `/projects/${p.pro_num}/quotation`;
  if (projectLocked(p)) redirect(withMsg(back, "관리팀·대표 승인이 끝난 프로젝트는 견적을 바꿀 수 없습니다.", "error"));
  const v = readLine(fd, false);
  if (!v.cate1) redirect(withMsg(back, "대분류를 골라 주세요.", "error"));
  await insertLine(p.pro_num, v, me.neo_id);
  redirect(withMsg(back, "견적 줄을 등록했습니다."));
}

/** 실행 견적 줄 등록·수정 (옛 payment_ok / payment_modi) */
export async function saveLine(fd: FormData) {
  const me = await requireUser();
  const p = await projectFor(me, num(fd, "pro_num"));
  const back = str(fd, "back", 1000) || `/projects/${p.pro_num}/lines`;
  const lineNum = num(fd, "num");
  const v = readLine(fd, true);
  if (!v.cate1) redirect(withMsg(back, "대분류를 골라 주세요.", "error"));
  if (lineNum) {
    const line = await getLine(lineNum);
    if (!line || line.pro_num !== p.pro_num) redirect(withMsg(back, "견적 줄을 찾을 수 없습니다.", "error"));
    if (!lineEditable(line, p)) redirect(withMsg(back, "지급요청이 진행 중이거나 승인된 줄은 고칠 수 없습니다.", "error"));
    await updateLine(lineNum, v, me.neo_id);
    redirect(withMsg(`/projects/${p.pro_num}/lines`, "수정했습니다."));
  }
  if (projectLocked(p)) redirect(withMsg(back, "관리팀·대표 승인이 끝난 프로젝트에는 줄을 더할 수 없습니다.", "error"));
  await insertLine(p.pro_num, v, me.neo_id);
  redirect(withMsg(back, "등록했습니다."));
}

export async function removeLine(fd: FormData) {
  const me = await requireUser();
  const p = await projectFor(me, num(fd, "pro_num"));
  const back = str(fd, "back", 1000) || `/projects/${p.pro_num}/lines`;
  const line = await getLine(num(fd, "num"));
  if (!line || line.pro_num !== p.pro_num) redirect(withMsg(back, "견적 줄을 찾을 수 없습니다.", "error"));
  if (!lineEditable(line, p)) redirect(withMsg(back, "지급요청이 진행 중이거나 승인된 줄은 지울 수 없습니다.", "error"));
  // 반려된 지급요청에 묶인 줄을 지우면 지급요청이 없는 줄을 가리키게 된다
  if (await paymentForLine(p.pro_num, line.num)) redirect(withMsg(back, "지급요청서에 묶인 줄입니다. 지급요청서를 먼저 지워 주세요.", "error"));
  await deleteLine(line.num);
  redirect(withMsg(back, "삭제했습니다."));
}
