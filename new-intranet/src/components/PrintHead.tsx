import type { ReactNode } from "react";
import type { Logo } from "@/lib/siteLogo";
import { PrintedAt, type Printed } from "./PrintedAt";
import { SiteLogo } from "./SiteLogo";

/**
 * 인쇄 문서(.print-doc)의 공통 머리·꼬리.
 * 페이먼트·회계 원장 대조표·완료보고서·견적서가 같은 모양을 쓴다: 왼쪽 큰 제목과 한 줄 설명, 오른쪽에 회사 로고·출력일(결재란이 있으면 그 자리는 결재란이고 로고는 제목 앞),
 * 맨 아래에 회사명·출력일 한 줄. 쪽 번호는 globals.css 의 @page 가 쪽마다 오른쪽 아래에 찍는다.
 * 예전에는 문서마다 머리 모양·글자 크기가 따로라(페이먼트 9pt·대조표 7pt·완료보고서 화면 그대로 5pt) 같은 회사 서류로 보이지 않았다.
 */
export type PrintStamp = {
  /** 회사명(시스템 설정 「화면 이름」) */
  site: string;
  /** 머리에 찍는 회사 로고(siteLogo.logoOf) */
  logo: Logo;
  /** 출력한 때와 사람: 「출력일 2026.12.24 15:30 · 홍길동」(PrintedAt) */
  printed: Printed;
};

export function PrintHead(props: PrintStamp & { title: string; sub: ReactNode; unit?: string; children?: ReactNode }) {
  return (
    <header className="pr-head">
      <div className="pr-title">
        <div className="pr-name">
          {props.children ? <SiteLogo logo={props.logo} /> : null}
          <h1>{props.title}</h1>
        </div>
        <p>{props.sub}</p>
      </div>
      {props.children ?? (
        <p className="pr-meta">
          <SiteLogo logo={props.logo} />
          <br />
          <PrintedAt {...props.printed} />
          {props.unit ? (
            <>
              <br />
              단위: {props.unit}
            </>
          ) : null}
        </p>
      )}
    </header>
  );
}

/** 문서 맨 아래 한 줄: 덧붙일 설명(note)이 있으면 앞에, 회사명·출력일은 뒤에 */
export function PrintFoot(props: Omit<PrintStamp, "logo"> & { note?: ReactNode }) {
  return (
    <footer className="pr-foot">
      {props.note ? <span>{props.note}</span> : <span />}
      <span>
        {props.site} · <PrintedAt {...props.printed} />
      </span>
    </footer>
  );
}
