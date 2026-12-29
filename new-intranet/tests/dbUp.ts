/**
 * DB 시험 공통 도우미. DB 를 쓰는 시험 파일은 모두 이것으로 「시험 DB에 닿는가」를 묻는다.
 *   - 로컬 설정(.env.local)을 읽는 곳도 여기 한 곳이다.
 *   - 시험을 시작할 때 DB 이름 잠금(guard.ts)을 쥔 때만 DB 시험을 한다.
 *   - 닿지 않으면 DB 시험은 건너뛴다(자동 배포 검사는 DB가 있어 건너뛴 시험이 하나라도 있으면 실패로 본다).
 *   - 닿으면 준비(표 만들기·자료 넣기)는 이 묻기 밖에서 한다: 준비가 실패하면 건너뛰지 않고 실패로 보이게.
 *     (예전에는 파일마다 준비까지 try 로 감싸 준비 실패가 조용히 「건너뜀」이 되었고, 확인 코드가 20곳에 복사돼 있었다)
 * tests/db-helper.test.ts 가 DB 를 쓰는 시험 파일이 이 도우미를 쓰는지 본다.
 */
import fs from "node:fs";
if (fs.existsSync(".env.local")) process.loadEnvFile(".env.local");
import mysql from "mysql2/promise";
import { inject } from "vitest";
import { connectionOptions } from "@/lib/db";
import { stillHeld, type TestLock } from "./guard";

let probe: Promise<boolean> | undefined;
/** 시험 DB 서버에 닿고, 이번 시험이 그 DB 를 혼자 쓰는가(한 번만 묻는다) */
export const dbUp = (): Promise<boolean> => (probe ??= reach(inject("testLock")));

/**
 * 시작할 때 잠금을 쥐지 못했으면(DB에 닿지 않았음) 지금 닿더라도 쓰지 않는다. 쥐었던 잠금이 풀렸거나 DB가 끊겼으면 건너뛰지 않고 실패로 알린다.
 * 파일마다 쓰는 DB 이름이 달라(시험용 DB를 새로 만드는 시험) DB 이름 없이 묻는다
 */
export async function reach(lock: TestLock): Promise<boolean> {
  if (!lock) return false;
  const c = await mysql.createConnection(connectionOptions({ database: undefined, connectTimeout: 3000 }));
  try {
    if (!(await stillHeld(c, lock))) throw new Error("시험 DB 잠금이 도중에 풀렸습니다. 다른 시험과 함께 돌 수 있어 멈춥니다. 처음부터 다시 돌려 주세요.");
    return true;
  } finally {
    await c.end();
  }
}
