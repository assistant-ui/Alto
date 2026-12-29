import { Coffee01Icon, Tree01Icon, ViewIcon } from "@hugeicons/core-free-icons";
import { GlassSheet, ListRow } from "alto-ui/kit";
import rooftops from "./places/rooftops.jpg";

export default function Stops() {
  return (
    <div style={{ position: "relative", width: "min(360px, 100%)", height: 520, overflow: "hidden", borderRadius: 32, background: `url(${rooftops}) center / cover`, boxShadow: "var(--shadow-card)" }}>
      <GlassSheet title="Lisbon walk">
        <ListRow title="Miradouro da Graça" about="The view, before it is busy" icon={ViewIcon} />
        <ListRow title="Coffee in Alfama" about="12 minutes down the hill" icon={Coffee01Icon} />
        <ListRow title="Parque Eduardo VII" about="By tram, 20 minutes" icon={Tree01Icon} />
      </GlassSheet>
    </div>
  );
}
