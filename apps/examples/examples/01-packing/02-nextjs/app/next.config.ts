import type { NextConfig } from "next";
import { withAlto } from "@alto-os/sdk/next";

// BUILD_ID set: the same code builds the same bundle. Without it Next.js makes a new id for each build.
const nextConfig: NextConfig = { generateBuildId: () => process.env.BUILD_ID ?? null };

// `next build` also writes the app as an Alto app and packs it into dist/app.wbn.
export default withAlto(nextConfig);
