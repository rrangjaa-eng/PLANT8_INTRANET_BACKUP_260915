import { newOnce } from "@/lib/action";

/** 등록 폼에 넣는 한 번용 표. 같은 폼이 두 번 전송돼도 서버는 한 번만 등록한다. */
export function Once() {
  return <input type="hidden" name="_once" value={newOnce()} />;
}
