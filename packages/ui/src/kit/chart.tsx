// The frame around a chart. The charts themselves are Diagrammatic's (`import { Line } from "diagrammatic"`), which take
// their colors from the tokens in chart.css. An entry of its own, so an app without charts doesn't load this.
import { Fit, Root, Tooltip } from "diagrammatic/interactive";
import type { ReactNode } from "react";

/**
 * Draws a chart as wide as its place: `children` gets the width, for the chart's own `width`. `tip` says what the mark
 * under the pointer is, from its place in the data. Give the chart a `title`, which is its name for who can't see it.
 */
export function Chart({ tip, children }: { tip?: (index: number, series?: string) => ReactNode; children: (width: number) => ReactNode }) {
  return (
    <Root className="chart">
      <Fit>{({ width }) => children(width)}</Fit>
      {tip && (
        <Tooltip className="chart-tip">
          {({ datum }) => {
            const words = tip(datum.index ?? -1, datum.series);
            return words && <div className="tip">{words}</div>;
          }}
        </Tooltip>
      )}
    </Root>
  );
}
