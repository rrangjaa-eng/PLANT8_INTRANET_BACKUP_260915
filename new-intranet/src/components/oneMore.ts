import { sure } from "@/lib/sure";

/**
 * 답이 끊긴 등록이 실은 저장됐는데 내용을 고쳐 다시 보냈을 때 묻는 말. 「확인」일 때만 새 표로 하나 더 등록한다.
 * 고친 것인지 다른 것을 새로 적은 것인지는 사람만 안다. 묻는 곳은 폼(FormKeeper)과 작은 창(useAsk) 둘이다.
 */
export const askOneMore = () => sure({ title: "하나 더 등록", text: "처음 것은 등록되었습니다.\n이것을 따로 하나 더 등록할까요?" });
