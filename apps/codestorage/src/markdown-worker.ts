import { settling } from "alto-ui/markdown-settled";
import { answers } from "alto-ui/within";
import { htmlOf } from "./markdown-html";

answers((text: string) => settling()(htmlOf(text)));
