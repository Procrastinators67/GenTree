import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // This app is its own package root. Without this, Next.js walks up to the
  // repository root, finds the second lockfile there and warns that it
  // cannot tell which one owns the build. Pointing the tracing root at
  // this folder keeps the build scoped to this app's dependencies and
  // keeps the standalone output flat, which is what the Cloudflare
  // packaging step expects.
  outputFileTracingRoot: import.meta.dirname,
  // The dev server is reached over both host names during local work, and
  // Next.js blocks the other name's script chunks unless it is allowed here.
  allowedDevOrigins: ["localhost", "127.0.0.1"],
  images: {
    remotePatterns: [
      { protocol: "http", hostname: "localhost" },
      { protocol: "http", hostname: "127.0.0.1" },
      { protocol: "https", hostname: "**" },
    ],
  },
  eslint: {
    ignoreDuringBuilds: false,
  },
};

export default nextConfig;
