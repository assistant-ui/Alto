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
import { IconButton } from "../components/button";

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
    // The image cropper: the image moves under a still square, veiled outside it. UI SDK places the image and the
    // selection.
    <ImageCropperRoot className="cropper flex flex-col gap-3 min-w-0" aria-label={label} src={src} mode="frame" aspectRatio={1} maxZoom={4} onCropChange={(crop) => onChange(crop)}>
      {({ error }) => (
        <>
          <ImageCropperViewport className="cropper-viewport box-border w-full aspect-[16/9] p-3 rounded-md bg-muted touch-none cursor-grab data-dragging:cursor-grabbing">
            <ImageCropperImage className="cropper-image select-none [-webkit-user-drag:none]" alt={alt} />
            <ImageCropperSelection className="cropper-selection box-border border border-white rounded-[22%] [box-shadow:0_0_0_1px_var(--tile-edge),0_0_0_9999px_color-mix(in_srgb,var(--bg)_75%,transparent)] [cursor:inherit] focus-visible:[outline:2px_solid_var(--ring)] focus-visible:outline-offset-2">
              <ImageCropperGrid className="cropper-grid hidden" />
            </ImageCropperSelection>
            {error ? <p role="alert" className="cropper-error absolute inset-0 flex items-center justify-center m-0 text-muted-foreground">The image did not load</p> : null}
          </ImageCropperViewport>
          <div className="cropper-bar flex items-center gap-2">
            <ImageCropperZoom className="cropper-zoom flex-1 min-w-0 h-5 m-0 p-0 border-0 appearance-none [background:none] cursor-pointer [&::-webkit-slider-runnable-track]:h-1 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:bg-input-line [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-4 [&&.cropper-zoom]:[&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:-mt-1.5 [&&.cropper-zoom]:[&::-webkit-slider-thumb]:rounded-[50%] [&&.cropper-zoom]:[&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:[box-shadow:0_0_0_1px_#0000001a,0_2px_4px_#0000001a] [&&.cropper-zoom.cropper-zoom]:[&::-moz-range-track]:h-1 [&&.cropper-zoom.cropper-zoom]:[&::-moz-range-track]:rounded-full [&&.cropper-zoom.cropper-zoom]:[&::-moz-range-track]:bg-input-line [&&.cropper-zoom]:[&::-moz-range-thumb]:w-4 [&&.cropper-zoom.cropper-zoom.cropper-zoom]:[&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:border-0 [&&.cropper-zoom.cropper-zoom.cropper-zoom]:[&::-moz-range-thumb]:rounded-[50%] [&&.cropper-zoom.cropper-zoom.cropper-zoom]:[&::-moz-range-thumb]:bg-white [&&.cropper-zoom]:[&::-moz-range-thumb]:[box-shadow:0_0_0_1px_#0000001a,0_2px_4px_#0000001a] focus-visible:[outline:none] [&:focus-visible::-webkit-slider-thumb]:[outline:2px_solid_var(--ring)] [&:focus-visible::-webkit-slider-thumb]:outline-offset-2 [&&.cropper-zoom]:[&:focus-visible::-moz-range-thumb]:[outline:2px_solid_var(--ring)] [&&.cropper-zoom]:[&:focus-visible::-moz-range-thumb]:outline-offset-2" />
            <ImageCropperRotate render={<IconButton icon="rotate-clockwise" label="Rotate" size="sm" />} />
          </div>
        </>
      )}
    </ImageCropperRoot>
  );
}
