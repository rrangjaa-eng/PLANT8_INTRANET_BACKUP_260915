/** 변경 기록에 증빙을 적는 말 한 곳. 이름에 계좌번호를 적어 올리는 일이 많아 가리고 적는다(기록은 계좌 끝 4자리만: audit.ts) */
import { maskFileName } from "./bankAccount";

export const fileSay = (f: { kind: string; name: string }) => `${f.kind} ${maskFileName(f.name)}`;
/** 여러 증빙의 이름을 적는 칸. 잘리면 뒤쪽 증빙이 언제 붙었는지 알 수 없어 자르지 않는다(audit.valuesOf) */
export const FILE_NAMES = "file_names";
