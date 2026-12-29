import { ChartHistogramIcon, File02Icon, GeometricShapes02Icon, GridTableIcon, PaintBoardIcon, Presentation03Icon, SourceCodeIcon } from "@hugeicons/core-free-icons";
import { CreateTiles } from "alto-ui/kit";

const make = () => {};

export default function Make() {
  return (
    <CreateTiles
      label="Make something"
      tiles={[
        { label: "Docs", icon: File02Icon, color: "blue", sketch: "writing", onClick: make },
        { label: "Slides", icon: Presentation03Icon, color: "orange", sketch: "slides", onClick: make },
        { label: "Sheets", icon: GridTableIcon, color: "green", sketch: "grid", onClick: make },
        { label: "Design", icon: PaintBoardIcon, color: "purple", sketch: "frame", onClick: make },
        { label: "Data", icon: ChartHistogramIcon, color: "red", sketch: "bars", onClick: make },
        { label: "Whiteboard", icon: GeometricShapes02Icon, color: "pink", sketch: "arrow", onClick: make },
        { label: "Make your own", icon: SourceCodeIcon, color: "gray", sketch: "shapes", onClick: make },
      ]}
    />
  );
}
