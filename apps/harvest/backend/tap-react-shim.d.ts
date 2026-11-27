// tap's hooks, for code inside a tap resource (statewire's own build reads "react" as this module, so hooks here run
// in the same resource). The module ships no types: they are React's.
declare module "@assistant-ui/tap/react-shim" {
  export { useEffect, useState } from "react";
}
