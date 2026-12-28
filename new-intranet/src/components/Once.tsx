import { newOnce } from "@/lib/action";
import { OnceField } from "./OnceField";

/** 등록 폼에 넣는 한 번용 표. 같은 폼이 두 번 전송돼도 서버는 한 번만 등록한다. 첫 표만 서버가 만들고, 그 뒤로는 화면이 쥔다(OnceField) */
export function Once() {
  return <OnceField first={newOnce()} />;
}
