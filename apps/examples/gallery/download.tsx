import { useEffect, useState } from "react";
import { projectUrl } from "./published.ts";

/** Read the bytes from the installed bundle before handing the file to the browser. A download
 * navigation can go straight to the sandbox server, which doesn't hold this app's files. */
export function useDownload(path?: string) {
  const [asset, setAsset] = useState<{ path: string; url: string }>();
  useEffect(() => {
    if (!path || import.meta.env.MODE !== "app") return;
    const request = new AbortController();
    let url: string | undefined;
    fetch(path, { signal: request.signal })
      .then((r) => {
        if (!r.ok || r.headers.get("content-type")?.startsWith("text/html")) throw new Error(path);
        return r.blob();
      })
      .then((blob) => {
        if (request.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setAsset({ path, url });
      })
      .catch(() => {
        if (!request.signal.aborted) setAsset({ path, url: `https://alto-os.com${path}` });
      });
    return () => {
      request.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [path]);
  if (import.meta.env.MODE !== "app") return path;
  return asset?.path === path ? asset?.url : undefined;
}

export function DownloadProject({ slug }: { slug: string }) {
  const href = useDownload(projectUrl(slug));
  return <a className="download-project" href={href} download={`alto-${slug}.zip`}>Download project</a>;
}
