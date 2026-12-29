// The installed app's sign-in hand-off pages' one script (workers/dashboard/handoff.ts HANDOFF_SCRIPT), built with the
// landing page. Safari's page: Copy puts its code on the clipboard. The app's page: Paste (where the browser can read
// the clipboard) puts the code in and signs in.
// The browser's page of Alto Desktop's hand-off goes back to the app with the code by itself, once, and shows it to copy
// when it is still here a few seconds later, or again. Safari asks about it first ("This is a non-secure form": the app
// listens at http on this computer), and the page hangs when its question about the password is open at the same time; so
// an app that takes the code as a link (data-to) gets it so, and for the first app, which doesn't, Safari's page sends nothing
// and is the code to copy.
const field = document.getElementById("code");

document.getElementById("copy")?.addEventListener("click", async (e) => {
  const button = e.currentTarget as HTMLButtonElement;
  try {
    await navigator.clipboard.writeText(field?.textContent?.trim() ?? "");
    button.textContent = "Copied";
  } catch {
    button.textContent = "Select the code to copy it";
  }
});

const paste = document.getElementById("paste") as HTMLButtonElement | null;
if (paste && field instanceof HTMLInputElement && navigator.clipboard?.readText) {
  paste.hidden = false;
  paste.addEventListener("click", async () => {
    try {
      field.value = (await navigator.clipboard.readText()).trim();
      field.form?.requestSubmit();
    } catch {
      field.focus();
    }
  });
}

const SHOW_MS = 4_000;
/** A link that nothing answers ends on the browser's own error page, so the way back is there to read first. */
const READ_MS = 1_000;
const back = document.getElementById("back");
const show = document.getElementById("show");
const to = back?.dataset.to;
const safari = navigator.vendor.startsWith("Apple");
if (back && show && (to || !safari)) {
  // named by where it goes, never by the code
  const went = `alto:handoff-went:${new URL(to ?? (back as HTMLFormElement).action).pathname}`;
  if (!sessionStorage.getItem(went)) {
    sessionStorage.setItem(went, "1");
    const code = (shown: boolean) => {
      show.hidden = !shown;
      back.hidden = shown;
    };
    code(false);
    setTimeout(() => code(true), SHOW_MS);
    if (to) setTimeout(() => location.assign(to), READ_MS);
    else (back as HTMLFormElement).submit();
  }
}
