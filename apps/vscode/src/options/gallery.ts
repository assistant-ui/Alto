// The extension gallery: Open VSX, since the Visual Studio Marketplace's terms allow only Microsoft's products to use it.
import type { OptionModule } from "../options";

const GALLERY = {
  serviceUrl: "https://open-vsx.org/vscode/gallery",
  itemUrl: "https://open-vsx.org/vscode/item",
  resourceUrlTemplate: "https://open-vsx.org/vscode/unpkg/{publisher}/{name}/{version}/{path}",
  extensionUrlTemplate: "https://open-vsx.org/vscode/gallery/{publisher}/{name}/latest",
  controlUrl: "",
  nlsBaseUrl: "",
};

export default (() => ({ productConfiguration: { extensionsGallery: GALLERY } })) satisfies OptionModule;
