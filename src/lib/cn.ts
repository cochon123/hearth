/**
 * The studio's class-name merger: `cn` from the `cn` package, told about the type sizes `globals.css` adds.
 *
 * Without this, `text-fine`, `text-ui` and `text-micro` look like colours to the merger, so `cn("text-foreground/75", "text-ui")` drops the colour and `cn("text-micro text-foreground/85")` drops the size.
 */
import { createCn } from "cn/config";

export const cn = createCn({
  extend: { classGroups: { "font-size": [{ text: ["fine", "ui", "micro"] }] } },
});
