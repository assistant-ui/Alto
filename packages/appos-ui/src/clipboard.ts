// Copying to the clipboard, the one way appOS's apps do it (appos-ui/clipboard: no components come with it).

/**
 * Copies text, falling back to the older copy command in embedded browsers that refuse the async clipboard. Rejects
 * when both are refused: show the text to copy by hand then.
 */
export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    if (!copyWithCommand(text)) throw new Error("The browser blocked copying to the clipboard.");
  }
}

function copyWithCommand(text: string) {
  const area = document.createElement("textarea");
  area.value = text;
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.append(area);
  area.select();
  try {
    return document.execCommand("copy");
  } finally {
    area.remove();
  }
}
