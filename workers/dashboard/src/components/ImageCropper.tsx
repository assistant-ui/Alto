import {
  ImageCropper as ImageCropperRoot,
  ImageCropperGrid,
  ImageCropperImage,
  ImageCropperRotate,
  ImageCropperSelection,
  ImageCropperViewport,
  ImageCropperZoom,
  type ImageCrop,
} from "@ui-sdk/react/image-cropper";
import { IconButton } from "./Button";

export { cropImage } from "@ui-sdk/react/image";
export type { ImageCrop };

/**
 * The design system's image cropper (Base's ImageCropper, as a frame): a square that stays still while the image under
 * it is dragged, zoomed and turned. `onChange` gets the crop, in the image's own pixels, for `cropImage` to cut.
 * Dragging, the arrow keys, the wheel, pinching and the slider's ARIA come from UI SDK.
 */
export function ImageCropper({ src, alt, label, onChange }: {
  /** The image's address, such as an object URL for a picked file. */
  src: string;
  alt: string;
  /** The cropper's name for assistive technology. */
  label: string;
  onChange: (crop: Required<ImageCrop>) => void;
}) {
  return (
    <ImageCropperRoot className="cropper" aria-label={label} src={src} mode="frame" aspectRatio={1} maxZoom={4} onCropChange={(crop) => onChange(crop)}>
      {({ error }) => (
        <>
          <ImageCropperViewport className="cropper-viewport">
            <ImageCropperImage className="cropper-image" alt={alt} />
            <ImageCropperSelection className="cropper-selection">
              <ImageCropperGrid className="cropper-grid" />
            </ImageCropperSelection>
            {error ? <p className="cropper-error">The image did not load</p> : null}
          </ImageCropperViewport>
          <div className="cropper-bar">
            <ImageCropperZoom className="cropper-zoom" />
            <ImageCropperRotate render={<IconButton icon="rotate-clockwise" label="Rotate" size="sm" />} />
          </div>
        </>
      )}
    </ImageCropperRoot>
  );
}
