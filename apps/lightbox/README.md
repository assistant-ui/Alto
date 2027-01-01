# Lightbox

Lightbox (`apps/lightbox`, in the App Store) lays out every screen of an
app as live frames on one canvas, by surface, on a desktop and a phone, light
and dark, and pins feedback anywhere (C, then click). Its files are scene
sources: a URL that serves `lightbox.json` (`{ name, scenes: [{ id, surface,
title, page, phoneQuery?, devices?, schemes?, note? }], feedback?, pins? }`,
URLs relative to it; a scene's `note` is its frame's tooltip) and the pages.
Double-click a frame to use it, Esc to leave it. A page answers `{ type: "lightbox:inspect",
id, x, y }` from its parent with `{ type: "lightbox:inspected", id, element,
crop }` (a PNG data URL), since the app can't read another origin's DOM. A
pin is `POST feedback { pin, crop }`; `GET pins` lists them with a state and
label. A host can serve the app a LiveWorker whose `/source` answers a signed
source URL (nomOS does: its release's design scenes, pins as threads to nom).
A host's source has no **Change source** button.
Pages, `feedback` and `pins` must stay on the source's origin. Only a host's
source gets local network access for its frames, since a typed URL can name
any host.

Pins refresh when you return to the tab or focus the window, even with the
Pins panel closed. Opening the panel also refreshes pins. While the panel
is open and the page is visible, pins refresh every minute.

With scenes open from a URL you typed, including one saved for this file
on this device, choose **Change source** to enter a new URL. You can
dismiss the form with **Cancel** or Esc before you submit it.

**Open** hides the form. To cancel while the new URL is loading, choose
**Change source** again, then choose **Cancel** or press Esc. If the load
fails, the form reopens with the URL you tried so you can retry or cancel.

Cancelling keeps the saved URL and returns you to the open scenes without
reloading them. The next time you choose **Change source**, the form shows
the current source's URL.
