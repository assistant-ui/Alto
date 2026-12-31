import { Alert02Icon, RefreshIcon, Tick02Icon, Upload01Icon } from "@hugeicons/core-free-icons";
import { FileInput as Root, FileInputDropzone, FileInputItem, FileInputItemRemove, FileInputList, FileInputTrigger, formatFileSize, type FileRejection } from "@ui-sdk/react/file-input";
import { Progress, ProgressIndicator, ProgressTrack } from "@ui-sdk/react/progress";
import { useEffect, useState } from "react";
import { fileIcon } from "../files/file-icon";
import { useName } from "./field";
import { Icon } from "./icons";
import { IconButton } from "./icon-button";
import { ErrorShake, NumberPop } from "./motion";
import "./file-input.css";

function Thumb({ file }: { file: File }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!file.type.startsWith("image/")) return;
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => (setUrl(undefined), URL.revokeObjectURL(next));
  }, [file]);
  return <span className="files-thumb">{url ? <img src={url} alt="" onError={() => setUrl(undefined)} /> : <Icon name={fileIcon({ did: "", ext: "preview" }, file.name)} size={16} />}</span>;
}

/** One file: its row fills as it goes up, and at the end what is behind it fades and a tick lands on its picture. */
function One({ file, at, onRetry }: { file: File; at?: number | "failed"; onRetry?: (file: File) => void }) {
  const failed = at === "failed";
  const going = typeof at === "number" && at < 1;
  const percent = failed ? 0 : Math.round((at ?? 0) * 100);
  return (
    <>
      {at !== undefined && !failed && (
        <Progress className="files-progress" value={percent} aria-label={`Uploading ${file.name}`} data-done={going ? undefined : ""}>
          <ProgressTrack>
            <ProgressIndicator className="files-fill" />
          </ProgressTrack>
        </Progress>
      )}
      <span className="files-face">
        <Thumb file={file} />
        {(failed || at === 1) && (
          <span className={failed ? "files-mark is-failed" : "files-mark"}>
            <Icon name={failed ? Alert02Icon : Tick02Icon} size={10} />
          </span>
        )}
      </span>
      <span className="files-name">
        {file.name}
        {failed && <span role="status">Didn't upload</span>}
      </span>
      {going ? (
        <span className="files-size is-going" aria-hidden>
          <NumberPop value={`${percent}%`} />
        </span>
      ) : (
        !failed && <span className="files-size">{formatFileSize(file.size)}</span>
      )}
      {failed && onRetry && <IconButton icon={RefreshIcon} label={`Try ${file.name} again`} onClick={() => onRetry(file)} />}
      <FileInputItemRemove render={<IconButton icon="close" label={going ? `Stop ${file.name}` : `Remove ${file.name}`} size={14} />} />
    </>
  );
}

/**
 * Takes files that are dropped on it, pasted, or picked, and lists them. It only holds them: sending them is the app's.
 * `button`: a button alone, for one file or where there is no room to drop. `prompt`: what it says about dropping, which a touch screen leaves out. `accept`: kinds and endings, as "image/*" and
 * ".pdf". `maxSize` is in bytes. One it can't take shakes it, and it says why under it. `progress`: how far each has gone up,
 * from 0 to 1, or "failed", which `onRetry` tries again; undefined for one that isn't being sent.
 */
export function FileInput({ label, value, multiple, button, accept, maxFiles, maxSize, prompt, hint, action, disabled, progress, onRetry, onChange }: {
  label?: string;
  value: File[];
  multiple?: boolean;
  button?: boolean;
  accept?: string[];
  maxFiles?: number;
  maxSize?: number;
  prompt?: string;
  hint?: string;
  action?: string;
  disabled?: boolean;
  progress?: (file: File) => number | "failed" | undefined;
  onRetry?: (file: File) => void;
  onChange: (files: File[]) => void;
}) {
  const name = useName(label);
  const [turned, setTurned] = useState<FileRejection[]>([]);
  const [tries, setTries] = useState(0);
  const why = ({ file, reasons: [reason] }: FileRejection) =>
    reason === "file-type"
      ? `${file.name} is a kind of file that can't be added.`
      : reason === "file-too-large"
        ? `${file.name} is larger than ${formatFileSize(maxSize!)}.`
        : reason === "too-many-files"
          ? `There was no room for ${file.name}.`
          : `${file.name} can't be added.`;
  const said = (
    <ul className="files-turned">
      {turned.map((one, i) => (
        <li key={i}>{why(one)}</li>
      ))}
    </ul>
  );
  const browse = action ?? (multiple ? "Browse files" : "Choose a file");
  return (
    <Root
      className="files-box"
      value={value}
      multiple={multiple}
      accept={accept}
      maxFiles={maxFiles}
      maxSize={maxSize}
      disabled={disabled}
      onValueChange={(files) => (setTurned([]), onChange(files))}
      onReject={(files) => (setTurned(files), setTries((n) => n + 1))}
    >
      <ErrorShake error={turned.length ? "turned" : undefined} tries={tries} said={said}>
        {button ? (
          <div className="files-row">
            <FileInputTrigger className="outline-btn" aria-label={name ? `${name}: ${browse}` : undefined}>
              <Icon name={Upload01Icon} size={16} />
              {browse}
            </FileInputTrigger>
            <span>{value.length > 1 ? `${value.length} files` : (value[0]?.name ?? "No file yet")}</span>
          </div>
        ) : (
          <FileInputDropzone className="files-zone">
            <Icon name={Upload01Icon} size={20} />
            <p className="by-mouse">{prompt ?? (multiple ? "Drop files here" : "Drop a file here")}</p>
            {hint && <p className="files-hint">{hint}</p>}
            <FileInputTrigger className="outline-btn" aria-label={name ? `${name}: ${browse}` : undefined}>{browse}</FileInputTrigger>
          </FileInputDropzone>
        )}
      </ErrorShake>
      {!button && value.length > 0 && (
        <FileInputList className="files-list" aria-label={name || "Files"}>
          <FileInputItem className="files-one">
            {({ file }) => <One file={file} at={progress?.(file)} onRetry={onRetry} />}
          </FileInputItem>
        </FileInputList>
      )}
    </Root>
  );
}
