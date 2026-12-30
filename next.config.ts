import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: false,
  serverExternalPackages: ["exceljs", "unpdf", "@react-pdf/renderer"],
  outputFileTracingIncludes: {
    "/api/export/pdf": [
      "./node_modules/@expo-google-fonts/noto-sans-devanagari/package.json",
      "./node_modules/@expo-google-fonts/noto-sans-devanagari/400Regular/NotoSansDevanagari_400Regular.ttf",
    ],
  },
  turbopack: { root: process.cwd() },
  outputFileTracingExcludes: {
    "/": [".data/**/*"],
    "/*": [".data/**/*"],
    "next-server": [".data/**/*"],
  },
};

export default nextConfig;
