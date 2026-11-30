import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  experimental: {
    agentUpgrade: "security",
  },
  async rewrites() {
    const apiOrigin = process.env.WEB_API_ORIGIN ?? "http://localhost:4000";

    return [
      { source: "/api/:path*", destination: `${apiOrigin}/api/:path*` },
      { source: "/oidc/:path*", destination: `${apiOrigin}/oidc/:path*` },
      {
        source: "/.well-known/:path*",
        destination: `${apiOrigin}/.well-known/:path*`,
      },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
