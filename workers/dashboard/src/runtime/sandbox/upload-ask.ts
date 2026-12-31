// What Library asks of an upload, apart from what does it (upload-files.ts): that is loaded at the first one.

/** What Library asks about one on its way by the id it gave it, before that. `uploads` in alto.files.all() says this shell has it. */
export const UPLOADING = "uploading:";
export const STOP_UPLOAD = "stop-upload:";

/** Library's ask: a file of the person's, and where it goes. */
export interface UploadAsk {
  upload: string;
  file: File;
  host: string;
  folder: string;
}
export const isUpload = (key: unknown): key is UploadAsk => {
  const k = key as Partial<UploadAsk> | null;
  return typeof k === "object" && !!k && typeof k.upload === "string" && k.file instanceof File && typeof k.host === "string" && typeof k.folder === "string";
};
