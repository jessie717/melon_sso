import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async rewrites() {
    const api = process.env.API_ORIGIN ?? "http://127.0.0.1:3001";
    return [
      {
        source: "/api/:path*",
        destination: `${api}/api/:path*`,
      },
      {
        source: "/oidc/:path*",
        destination: `${api}/oidc/:path*`,
      },
      {
        source: "/.well-known/:path*",
        destination: `${api}/.well-known/:path*`,
      },
      {
        source: "/health/:path*",
        destination: `${api}/health/:path*`,
      },
    ];
  },
};

export default nextConfig;
