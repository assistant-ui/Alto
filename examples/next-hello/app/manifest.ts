import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return { name: "Next Hello", short_name: "Next Hello", start_url: "/", display: "standalone" };
}
