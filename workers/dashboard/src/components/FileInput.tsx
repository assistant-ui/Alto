import { useState } from "react";
import { FileInput as FileInputRoot, FileInputDropzone, FileInputTrigger, formatFileSize, type FileRejection } from "@ui-sdk/react/file-input";
import { Button } from "./Button";
import { Icon } from "./Icon";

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
    <FileInputRoot
      className="file-input"
      value={NONE}
      accept={accept}
      maxSize={maxSize}
      onValueChange={(files) => {
        setRejected([]);
        if (files[0]) onFile(files[0]);
      }}
      onReject={setRejected}
    >
      <FileInputDropzone className="file-input-zone">
        <Icon name="upload-01" size={20} />
        <p className="file-input-prompt">{prompt}</p>
        {hint && <p className="file-input-hint">{hint}</p>}
        <FileInputTrigger render={<Button className="secondary" />}>{action}</FileInputTrigger>
      </FileInputDropzone>
      {rejected.length > 0 && (
        <ul className="file-input-rejected" role="alert">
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
