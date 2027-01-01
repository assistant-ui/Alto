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
Typed URLs and file links (`/a/<did>/<name>#d=<base64url URL>`) work too.
Pages, `feedback` and `pins` must stay on the source's origin. Only a host's
source gets local network access for its frames, since a link can name any host.

After **Change source**, choose **Cancel** or press Esc to return to the open
scenes without reloading them, even if the new URL failed or is still loading.
The next time you choose **Change source**, the form shows the current source's
URL.
