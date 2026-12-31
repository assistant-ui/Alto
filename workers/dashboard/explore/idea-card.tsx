// What Alto is, beside its video at Explore's foot: Registry's piece from SaaS to SaaF, made small. The kit's styles are kept inside
// .explore-idea, as the page around it is drawn in another design system's, and named here one by one, as the shell takes none by itself.
import "alto-ui/kit/shared.css?scoped=explore-idea";
import "alto-ui/kit.css?scoped=explore-idea";
import "alto-ui/kit/scrubber.css?scoped=explore-idea";
import ServiceToFile from "../../../apps/registry/src/widgets/service-to-file";
import "./idea-card.css";

/** In English, as the video beside it is. */
export const IdeaCard = () => (
  <div className="explore-idea" lang="en" dir="ltr">
    <ServiceToFile />
  </div>
);
