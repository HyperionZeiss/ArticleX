import type { NextConfig } from "next";

const localApiProxyTarget =
  process.env.LOCAL_API_PROXY_TARGET ?? "http://localhost:8080";

const nextConfig: NextConfig = {
  output: "standalone",
  async rewrites() {
    if (process.env.NODE_ENV !== "development") {
      return [];
    }

    return [
      {
        source: "/api/:path*",
        destination: `${localApiProxyTarget}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
