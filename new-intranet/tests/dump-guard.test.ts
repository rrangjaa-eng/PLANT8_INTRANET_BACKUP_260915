import { describe, expect, it } from "vitest";
import { DumpRejected, safeDump } from "../scripts/dumpGuard";

// 예전 서버 덤프 거르기(다른 분야 빈틈 S-01). 모양은 mysqldump 8.0 --databases 출력(9월 백업)과 같게 만든다
const HEAD = `-- MySQL dump 10.13
/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!50503 SET NAMES utf8mb4 */;
/*!40103 SET @OLD_TIME_ZONE=@@TIME_ZONE */;
/*!40103 SET TIME_ZONE='+00:00' */;
/*!40014 SET @OLD_UNIQUE_CHECKS=@@UNIQUE_CHECKS, UNIQUE_CHECKS=0 */;
/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;
CREATE DATABASE /*!32312 IF NOT EXISTS*/ \`A\` /*!40100 DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci */ /*!80016 DEFAULT ENCRYPTION='N' */;
USE \`A\`;
DROP TABLE IF EXISTS \`fone_member\`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE \`fone_member\` (
  \`neo_no\` int NOT NULL AUTO_INCREMENT,
  \`neo_id\` varchar(45) DEFAULT NULL COMMENT 'id; SELECT',
  PRIMARY KEY (\`neo_no\`)
) ENGINE=InnoDB AUTO_INCREMENT=3 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
LOCK TABLES \`fone_member\` WRITE;
/*!40000 ALTER TABLE \`fone_member\` DISABLE KEYS */;
`;
const TAIL = `/*!40000 ALTER TABLE \`fone_member\` ENABLE KEYS */;
UNLOCK TABLES;
/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE */;
/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;
`;
const dump = (rows: string) => HEAD + rows + "\n" + TAIL;
const OK_ROW = "INSERT INTO `fone_member` VALUES (1,'kim'),(2,'USE `B`;\\nGRANT ALL ON *.* TO x; -- \\'),'),(3,NULL),(4,0x00ff),(-5,1.5e3);";
const reject = (sql: string) => expect(() => safeDump(sql, "A", "A_aws_new")).toThrow(DumpRejected);

describe("예전 서버 덤프 거르기 (다른 분야 S-01)", () => {
  it("mysqldump 모양은 받고, DB 이름 줄만 바꾸며 자료 줄은 바이트 그대로 둔다", () => {
    const out = safeDump(dump(OK_ROW), "A", "A_aws_new");
    expect(out).toContain("IF NOT EXISTS*/ `A_aws_new` ");
    expect(out).toContain("USE `A_aws_new`;");
    expect(out).not.toMatch(/USE `A`;/);
    expect(out).toContain(OK_ROW.slice(0, -1)); // 글자 안의 USE·GRANT·; 는 값이다
    expect(out).not.toContain("-- MySQL dump"); // 주석은 뺀다
  });

  it("MariaDB 덤프 첫 줄(sandbox)과 세션 SET은 받는다", () => {
    expect(() => safeDump("/*M!999999\\- enable the sandbox mode */ \n" + dump(OK_ROW), "A", "B")).not.toThrow();
  });

  it("다른 DB로 옮기거나 다른 DB를 만들거나 DB 이름을 붙인 표는 거절", () => {
    reject(dump(OK_ROW).replace("USE `A`;", "USE `A`;\nUSE `PLANT8`;"));
    reject(dump(OK_ROW).replace("CREATE DATABASE /*!32312 IF NOT EXISTS*/ `A`", "CREATE DATABASE /*!32312 IF NOT EXISTS*/ `B`"));
    reject(dump("INSERT INTO `PLANT8`.`fone_member` VALUES (9,'x');"));
    reject(dump("INSERT INTO `fone_member` VALUES (9,'x');") + "DROP TABLE IF EXISTS `PLANT8`.`x`;");
  });

  it("새 인트라넷 표(app_…)는 이름만 대도 거절", () => {
    reject(dump("INSERT INTO `app_member_auth` VALUES ('admin','$2b$10$x');"));
    reject(dump(OK_ROW) + "DROP TABLE IF EXISTS `APP_setting`;");
    reject(dump(OK_ROW) + "CREATE TABLE `app_x` (`a` int) ENGINE=InnoDB;");
  });

  it("자료 넣기·표 만들기 말고 다른 문장은 모두 거절", () => {
    for (const bad of [
      "UPDATE `fone_member` SET neo_id='x';",
      "DELETE FROM `fone_member`;",
      "GRANT ALL ON *.* TO 'x'@'%';",
      "CREATE USER 'x'@'%' IDENTIFIED BY 'y';",
      "DROP DATABASE `A`;",
      "SET GLOBAL local_infile=1;",
      "SET @@GLOBAL.read_only=0;",
      "/*!50000 GRANT ALL ON *.* TO 'x'@'%' */;",
      "/*!40101 SET NAMES utf8mb4; GRANT ALL ON *.* TO x */;",
      "/*!40101 SET NAMES utf8mb4 */ DELETE FROM `fone_member`;",
      "DELIMITER ;;\nCREATE TRIGGER t BEFORE INSERT ON fone_member FOR EACH ROW SET NEW.neo_id='x' ;;\nDELIMITER ;",
      "/*!50003 CREATE*/ /*!50003 TRIGGER `t` BEFORE INSERT ON `fone_member` FOR EACH ROW SET NEW.neo_id = 'x' */;",
      "/*!50001 CREATE VIEW `v` AS SELECT 1 */;",
      "LOAD DATA INFILE '/etc/passwd' INTO TABLE `fone_member`;",
      "SELECT * FROM `fone_member` INTO OUTFILE '/tmp/x';",
    ])
      reject(dump(OK_ROW) + bad);
  });

  it("값 자리의 식(하위 SELECT 등)과 다른 표를 끌어오는 표 정의는 거절", () => {
    reject(dump("INSERT INTO `fone_member` VALUES (9,(SELECT pass_hash FROM app_member_auth LIMIT 1));"));
    reject(dump("INSERT INTO `fone_member` VALUES (9,CONCAT('a','b'));"));
    reject(dump("INSERT INTO `fone_member` SELECT * FROM `app_member_auth`;"));
    reject(dump(OK_ROW) + "CREATE TABLE `x` (`a` int) ENGINE=MERGE UNION=(`fone_member`);");
    reject(dump(OK_ROW) + "CREATE TABLE `x` (`a` int) ENGINE=FEDERATED CONNECTION='mysql://u@h/d/t';");
    reject(dump(OK_ROW) + "CREATE TABLE `x` (`a` int, FOREIGN KEY (`a`) REFERENCES `fone_member` (`neo_no`)) ENGINE=InnoDB;");
    reject(dump(OK_ROW) + "CREATE TABLE `x` LIKE `fone_member`;");
    reject(dump(OK_ROW) + "CREATE TABLE `x` (`a` int) ENGINE=InnoDB AS SELECT 1;");
  });

  it("글자 값이 끝나는 자리를 바꾸는 설정(백슬래시 끄기·따옴표 모드·다른 글자 묶음)은 거절", () => {
    // 이런 값이 통하면 여기서 글자로 본 'x\\'); GRANT …' 를 MySQL 이 명령으로 실행한다
    reject("/*!40101 SET SQL_MODE='NO_BACKSLASH_ESCAPES' */;\n" + dump(OK_ROW));
    reject("/*!40101 SET SQL_MODE='ANSI_QUOTES' */;\n" + dump(OK_ROW));
    reject("/*!40101 SET NAMES gbk */;\n" + dump(OK_ROW));
    reject("/*!40101 SET character_set_client = big5 */;\n" + dump(OK_ROW));
    reject("/*!40101 SET SQL_MODE=@x */;\n" + dump(OK_ROW));
    reject("SET @x = 'NO_BACKSLASH_ESCAPES';\n" + dump(OK_ROW));
  });

  it("닫히지 않은 글자·주석, 끝(;) 없는 문장, DB 이름 줄 없는 덤프는 거절", () => {
    reject(dump("INSERT INTO `fone_member` VALUES (9,'x);"));
    reject(dump(OK_ROW) + "/* 열린 주석");
    reject(dump(OK_ROW) + "UNLOCK TABLES");
    reject("INSERT INTO `fone_member` VALUES (1,'a');");
  });
});
