-- 반려할 때의 페이먼트 내용. 다시 올라왔을 때 결재 화면이 「반려 뒤 바뀐 것」을 전과 후로 보인다(여러 명이 쓸 때 보고서 11번).
-- 페이먼트마다 마지막 반려 때의 것 하나만 둔다. 대표 승인까지 끝나면 지운다. snap: JSON { 칸: 값 }
CREATE TABLE IF NOT EXISTS app_payment_reject (
  pay_num     INT        NOT NULL PRIMARY KEY,
  snap        MEDIUMTEXT NOT NULL,
  rejected_at DATETIME   NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
