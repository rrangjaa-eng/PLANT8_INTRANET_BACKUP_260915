import { vi } from "vitest";
import { kstYear } from "@/lib/dates";

/**
 * 시계를 올해 6월 15일 낮으로 세운다(날짜만, 타이머는 그대로). 연말에 돌리면 「내일부터 40일」이 내년으로 넘어가 내년 연차에서 빠지므로 기댓값이 달라진다.
 * 오늘 날짜를 상수에 담기 전에 부른다
 */
export const midYear = () => {
  vi.useRealTimers(); // 앞 시험이 시계를 다른 해로 옮겼어도 올해로 돌아온다
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${kstYear()}-06-15T03:00:00Z`) });
};
