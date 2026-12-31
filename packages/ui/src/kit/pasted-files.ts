/** Whether there are words in it: U+FFFC stands for a picture. */
const worded = (text: string) => /[^\s\uFFFC]/.test(text);

/** The files of a paste. None where its HTML has words, and they came as text too: a copy from a document or a sheet can come with a picture of it, and the words go in. A picture copied by itself has no words in its HTML, though its address may be the text. */
export function pastedFiles({ clipboardData: data }: { clipboardData: DataTransfer | null }): File[] {
  if (!data?.files.length) return [];
  const { body } = new DOMParser().parseFromString(data.getData("text/html"), "text/html");
  // Text that isn't shown.
  for (const el of body.querySelectorAll("style, script, title")) el.remove();
  return worded(body.textContent) && worded(data.getData("text/plain")) ? [] : [...data.files];
}
