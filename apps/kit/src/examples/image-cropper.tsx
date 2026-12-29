import { cropImage, ImageCropper, Segments, type ImageCrop } from "alto-ui/kit";
import { useEffect, useState } from "react";

const LAKE = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="720" height="480"><linearGradient id="s" x2="0" y2="1"><stop stop-color="#8fb7e8"/><stop offset="1" stop-color="#fbd9c0"/></linearGradient><rect width="720" height="480" fill="url(#s)"/><circle cx="500" cy="170" r="52" fill="#fff4e2"/><path d="M0 310 190 150l170 150 110-80 250 130v130H0z" fill="#7d8fb8"/><path d="M0 350l230-90 200 100 290-80v200H0z" fill="#4d6390"/><path d="M0 390h720v90H0z" fill="#a9c4e6"/></svg>',
)}`;
const RATIOS = { free: undefined, square: 1, wide: 16 / 9 };

export default function Cropper() {
  const [ratio, setRatio] = useState<keyof typeof RATIOS>("free");
  const [crop, setCrop] = useState<ImageCrop>();
  const [face, setFace] = useState<string>();
  useEffect(() => () => void (face && URL.revokeObjectURL(face)), [face]);
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(240px, 100%), 1fr))", alignItems: "start", gap: 24, width: "min(680px, 100%)" }}>
      <div style={{ display: "grid", justifyItems: "start", gap: 12 }}>
        <Segments label="Shape" value={ratio} options={[{ value: "free", label: "Free" }, { value: "square", label: "Square" }, { value: "wide", label: "Wide" }]} onChange={setRatio} />
        <ImageCropper label="Cover" src={LAKE} alt="A lake under two hills at dusk" ratio={RATIOS[ratio]} />
      </div>
      <div style={{ display: "grid", gap: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, height: 36 }}>
          <button type="button" className="solid-btn" onClick={async () => crop && setFace(URL.createObjectURL(await cropImage(LAKE, crop, { width: 96, shape: "circle" })))}>Save photo</button>
          {face && <img src={face} alt="The new photo" width={36} height={36} />}
        </div>
        <ImageCropper label="Your photo" src={LAKE} alt="A lake under two hills at dusk" frame round ratio={1} value={crop} onChange={setCrop} />
      </div>
    </div>
  );
}
