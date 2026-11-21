/**
 * Hands ctrl+wheel on `iframe` to the app at `origin`, at the same point in
 * the frame's own pixels. `skip` leaves the pinch to the page (the canvas
 * layout zooms the canvas). Returns the cleanup.
 */
export declare function forwardFramePinch(iframe: HTMLIFrameElement, origin: string, skip?: () => boolean): () => void;
