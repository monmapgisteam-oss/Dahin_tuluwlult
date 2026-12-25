import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: false,
  devIndicators: false,
  // Төлөвлөгөөний зургийн хоосон хавтан файлд хадгалагдахгүй: байхгүй хавтан бүрд нэг тунгалаг зураг өгнө.
  rewrites: async () => ({ beforeFiles: [], afterFiles: [], fallback: [{ source: "/master/:path*", destination: "/master/blank.webp" }] }),
};
export default nextConfig;
