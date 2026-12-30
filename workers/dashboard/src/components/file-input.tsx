import { useState } from "react";
import { FileInput as FileInputRoot, FileInputDropzone, FileInputTrigger, formatFileSize, type FileRejection } from "@ui-sdk/react/file-input";
import { Button } from "./button";
import { Icon } from "./icon";

const NONE: File[] = [];

/**
 * The design system's file dropper (Base's FileInput): an area to drop a file on, with a button that opens the picker.
 * It hands each file to `onFile` and holds none, and says by itself why a file was turned away. Picking, dropping,
 * pasting and the announcements come from UI SDK.
 */
export function FileInput({ accept, maxSize, prompt, hint, action = "Choose a file", onFile }: {
  /** MIME types, wildcards and extensions, such as `["image/*", ".pdf"]`. Without it, any file. */
  accept?: string | string[];
  /** The largest file it takes, in bytes. */
  maxSize?: number;
  /** What it says about dropping, which a touch screen leaves out: `hint` has to make sense without it. */
  prompt: string;
  hint?: string;
  action?: string;
  onFile: (file: File) => void;
}) {
  const [rejected, setRejected] = useState<FileRejection[]>([]);
  const why = (reason: string) =>
    reason === "file-type" ? "this type is not accepted"
    : reason === "file-too-large" ? `larger than ${formatFileSize(maxSize ?? 0)}`
    : reason === "too-many-files" ? "only one file fits"
    : reason;
  return (
    // The file dropper: an area to drop a file on, with a button that opens the picker.
    <FileInputRoot
      className="file-input flex flex-col gap-2 min-w-0 text-ui leading-ui [.sheet>&]:mt-5"
      value={NONE}
      accept={accept}
      maxSize={maxSize}
      onValueChange={(files) => {
        setRejected([]);
        if (files[0]) onFile(files[0]);
      }}
      onReject={setRejected}
    >
      <FileInputDropzone className="file-input-zone flex flex-col items-center gap-1 py-6 px-4 [border:1px_dashed_var(--placeholder)] rounded-lg text-muted-foreground text-center [transition:border-color_150ms_ease-out,background-color_150ms_ease-out] data-drag-accept:border-foreground data-drag-accept:bg-muted [&.file-input-zone]:data-drag-reject:border-danger data-drag-reject:text-danger [&>.button]:mt-2 motion-reduce:[transition:none]!">
        <Icon name="upload-01" size={20} />
        <p className="file-input-prompt pointer-coarse:hidden mt-1 mx-0 mb-0 text-foreground font-book [.file-input-zone[data-drag-reject]>&]:text-inherit">{prompt}</p>
        {hint && <p className="file-input-hint m-0 text-caption leading-caption">{hint}</p>}
        <FileInputTrigger render={<Button className="secondary" />}>{action}</FileInputTrigger>
      </FileInputDropzone>
      {rejected.length > 0 && (
        <ul className="file-input-rejected m-0 p-0 list-none text-danger text-caption leading-caption" role="alert">
          {rejected.map(({ file, reasons }) => (
            <li key={`${file.name}-${file.size}-${file.lastModified}`}>
              {file.name}: {reasons.map(why).join(", ")}
            </li>
          ))}
        </ul>
      )}
    </FileInputRoot>
  );
}
