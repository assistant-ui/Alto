import { FlipHorizontalIcon, FlipVerticalIcon, Rotate02Icon } from "@hugeicons/core-free-icons";
import { ImageCropper as Root, ImageCropperFlip, ImageCropperGrid, ImageCropperHandle, ImageCropperImage, ImageCropperRotate, ImageCropperSelection, ImageCropperViewport, ImageCropperZoom, type ImageCrop } from "@ui-sdk/react/image-cropper";
import type { ReactNode } from "react";
import { IconButton } from "./icon-button";
import "./image-cropper.css";

export { cropImage } from "@ui-sdk/react/image";
export type { ImageCrop };

const GRIPS = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const;

/**
 * Chooses the part of a picture to keep. A box to move and size over it, or with `frame` a still one that the picture is
 * dragged and zoomed under, as for a person's photo. `ratio`: its width over its height, else it is free. `round`: the box is a
 * circle. `value` is in the picture's own pixels: `cropImage` cuts the file by it, and takes `shape: "circle"` for a round one.
 * `children`: the app's own, in the bar under it, after the buttons that turn and flip.
 */
export function ImageCropper({ label, src, alt, value, frame, ratio, round, maxZoom = 4, disabled, onChange, onSave, children }: {
  label: string;
  src: string;
  alt: string;
  value?: ImageCrop;
  frame?: boolean;
  ratio?: number;
  round?: boolean;
  maxZoom?: number;
  disabled?: boolean;
  onChange?: (crop: Required<ImageCrop>) => void;
  onSave?: (crop: Required<ImageCrop>) => void;
  children?: ReactNode;
}) {
  return (
    <Root
      className="crop"
      aria-label={label}
      src={src}
      crop={value}
      mode={frame ? "frame" : "box"}
      aspectRatio={ratio}
      shape={round ? "circle" : "rectangle"}
      minWidth={48}
      minHeight={48}
      maxZoom={maxZoom}
      disabled={disabled}
      onCropChange={(to) => onChange?.(to)}
      onCropCommit={(to) => onSave?.(to)}
    >
      {({ error }) => (
        <>
          <ImageCropperViewport className="crop-view">
            <ImageCropperImage className="crop-image" alt={alt} />
            <ImageCropperSelection className="crop-box">
              <ImageCropperGrid className="crop-grid" />
            </ImageCropperSelection>
            {!frame && GRIPS.map((position) => <ImageCropperHandle key={position} className="crop-grip" position={position} />)}
            {error && <p role="alert" className="crop-error">The picture didn't load.</p>}
          </ImageCropperViewport>
          <div className="crop-bar">
            {frame && <ImageCropperZoom className="crop-zoom" />}
            <ImageCropperRotate render={<IconButton icon={Rotate02Icon} label="Turn" />} />
            {!frame && (
              <>
                <ImageCropperFlip render={<IconButton icon={FlipHorizontalIcon} label="Flip sideways" />} />
                <ImageCropperFlip direction="vertical" render={<IconButton icon={FlipVerticalIcon} label="Flip upside down" />} />
              </>
            )}
            {children}
          </div>
        </>
      )}
    </Root>
  );
}
