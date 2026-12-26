// Copying to the clipboard, the one way Alto's apps do it (alto-ui/clipboard: no components come with it).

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
  // An iPhone would raise its keyboard for a box that can be typed in.
  area.readOnly = true;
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
