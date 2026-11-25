import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  serverExternalPackages: ["mysql2", "bcryptjs", "nodemailer"],
  experimental: {
    // 도메인(intranet.plant8.co.kr)을 앞단 서버를 거쳐 연결해도 저장 동작이 "출처가 다르다"로 막히지 않게 한다.
    // 다른 주소를 쓰게 되면 ALLOWED_ORIGINS 환경 변수에 쉼표로 적는다.
    serverActions: {
      allowedOrigins: ["intranet.plant8.co.kr", ...(process.env.ALLOWED_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean)],
    },
  },
};

export default nextConfig;
