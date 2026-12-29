import { RefreshIcon } from "@hugeicons/core-free-icons";
import { Progress, ProgressIndicator, ProgressTrack } from "@ui-sdk/react/progress";
import { IconButton } from "./controls/icon-button";
import { NumberPop } from "./number-pop";
import { ShimmerText } from "./shimmer-text";
import "./image-generation.css";

/** A picture an assistant makes. Until its `src` is there a light runs over its place, with `progress` from 0 to 1 where that is known, and then it comes into focus over the words that asked for it. `size`: how large it is, "1024 × 1024". */
export function ImageGeneration({ prompt, src, progress, size, ratio = "1 / 1", status = "Making the picture", onAgain }: { prompt: string; src?: string; progress?: number; size?: string; ratio?: string; status?: string; onAgain?: () => void }) {
  const percent = progress === undefined ? undefined : Math.round(Math.min(Math.max(progress, 0), 1) * 100);
  return (
    <figure className="image-made" aria-busy={!src}>
      <div style={{ aspectRatio: ratio }}>
        {src && <img key={src} src={src} alt={prompt} draggable={false} />}
        {size && <small>{size}</small>}
        {!src && percent !== undefined && (
          <Progress value={percent} aria-label={status}>
            <ProgressTrack>
              <ProgressIndicator />
            </ProgressTrack>
          </Progress>
        )}
      </div>
      <figcaption>
        {src ? (
          <span>{prompt}</span>
        ) : (
          <>
            <ShimmerText>{status}</ShimmerText>
            {percent !== undefined && <NumberPop value={`${percent}%`} />}
          </>
        )}
        {src && onAgain && <IconButton icon={RefreshIcon} label="Make it again" size={16} onClick={onAgain} />}
      </figcaption>
    </figure>
  );
}
