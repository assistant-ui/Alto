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
  // Under a modal dialog the box can't be selected: the command would copy what is selected in the dialog, or nothing,
  // and answer true. So the text is given to the copy itself.
  let given = false;
  const give = (e: ClipboardEvent) => {
    e.clipboardData!.setData("text/plain", text);
    e.preventDefault();
    e.stopImmediatePropagation();
    given = true;
  };
  addEventListener("copy", give, true);
  try {
    document.execCommand("copy");
    return given;
  } finally {
    removeEventListener("copy", give, true);
    area.remove();
  }
}
