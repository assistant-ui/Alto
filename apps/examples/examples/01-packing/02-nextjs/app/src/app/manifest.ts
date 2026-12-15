import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return { name: "Next.js app", start_url: "/", display: "standalone" };
}
