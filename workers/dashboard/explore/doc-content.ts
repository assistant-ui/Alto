import chapters from "virtual:doc-articles";
import { chapterOf, type Doc } from "./doc-list";
import { firstDoc } from "./first-doc";
import { download, type Download } from "./reader-load";

// Search and the reader share downloads. After a failure the reader keeps its error until
// the next attempt, but a new visit or a new search asks for the chapter again.
const loaded = new Map<string, Download<Record<string, string>>>();

export function readArticle(doc: Doc): Download<Record<string, string>> {
  if (firstDoc?.slug === doc.slug) {
    const value = { [doc.slug]: firstDoc.html };
    return { promise: Promise.resolve(value), result: { value } };
  }
  return readChapter(chapterOf(doc));
}

function readChapter(name: string) {
  let body = loaded.get(name);
  if (!body) {
    body = download(chapters[name]().then((m) => m.default));
    loaded.set(name, body);
    body.promise.catch(() => loaded.delete(name));
  }
  return body;
}

export const readChapters = () => Promise.allSettled(Object.keys(chapters).map((name) => readChapter(name).promise));
