import type { NextConfig } from "next";

const config: NextConfig = {
  // The shared config package ships TypeScript source.
  transpilePackages: ["@aevum-kit/aevum"],
  // No dev badge: it ends up in screenshots and the demo recording.
  devIndicators: false,
};

export default config;
