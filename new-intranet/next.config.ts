import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  serverExternalPackages: ["mysql2", "bcryptjs", "nodemailer"],
};

export default nextConfig;
