import { useEffect } from "react";
import { Studio } from "@/editor/Studio";
import { LayoutProvider } from "./LayoutProvider";
import { revealChatWhenChosen, useChosenLayout } from "./layouts";

/** The studio's root: it reads the chosen experience once, here, and renders the studio inside that layout. Choosing another in settings renders it again; the house, the conversation and the view live in their stores, so nothing is lost. */
export function Root() {
  const layout = useChosenLayout();
  useEffect(() => revealChatWhenChosen(), []);
  useEffect(() => {
    document.documentElement.dataset.hearthLayout = layout.id;
  }, [layout.id]);
  return (
    <LayoutProvider layout={layout}>
      <Studio />
    </LayoutProvider>
  );
}
