import path from "node:path";
import type { NextConfig } from "next";
import { NOINDEX } from "./src/lib/noindex";

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  // 브라우저 보호 설정: 다른 사이트가 이 화면을 자기 화면 안에 끼워 넣지 못하게 하고(가짜 화면 위에 버튼을 겹쳐 누르게 하는 수법),
  // 파일 종류를 추측해 실행하지 않게 하며, 다른 사이트로 나갈 때 주소(프로젝트 번호 등)를 넘기지 않는다.
  // 검색 엔진이 어떤 화면·파일도 모으지 않게 한다(다른 분야 S-06). 로그인 앞뒤·그림·글꼴 파일까지 모든 주소에 붙는다.
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "X-Frame-Options", value: "SAMEORIGIN" },
        { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "same-origin" },
        { key: "X-Robots-Tag", value: NOINDEX },
      ],
    }];
  },
  // 브라우저용 React 의 이어받기 오류를 고쳐 묶는다(까닭과 지울 때는 scripts/reactReplayFix.cjs)
  webpack(config, { dev, isServer }) {
    if (!dev && !isServer) config.module.rules.push({ test: /react-dom-client\.production\.js$/, loader: path.resolve("scripts/reactReplayFix.cjs") });
    return config;
  },
  serverExternalPackages: ["mysql2", "bcryptjs", "nodemailer"],
  experimental: {
    // 도메인(intranet.plant8.co.kr)을 앞단 서버를 거쳐 연결해도 저장 동작이 "출처가 다르다"로 막히지 않게 한다.
    // 다른 주소를 쓰게 되면 이 목록에 더한다. ALLOWED_ORIGINS(쉼표로 구분)는 「빌드할 때」의 값만 들어간다:
    // standalone 빌드가 이 설정을 빌드 결과에 굳혀 두므로, Cloud Run 실행 환경 변수로 넣으면 반영되지 않는다.
    serverActions: {
      allowedOrigins: ["intranet.plant8.co.kr", ...(process.env.ALLOWED_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean)],
    },
  },
};

export default nextConfig;
