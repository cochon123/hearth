/**
 * The page's bootstrap: nothing of the studio is imported here, so the browser has nothing to fetch before it can paint the shell that `index.html` holds. Two frames after it starts
 * (the shell is on screen by then), it loads the page the address asks for (or a company's page, where its server wrote one), which replaces the shell.
 */
import { STUDIO_PAGES } from "@/studio-server/pages";

const path = location.pathname.replace(/\/+$/, "") || "/";
// (a company's page says what it is about in the page itself: `src/company/page.ts`; the id is written here so this file stays free of the studio's code)
const load = document.getElementById("hearth-company")
  ? () => import("./company")
  : path === "/print"
    ? () => import("./print")
    : STUDIO_PAGES.includes(path)
      ? () => import("./studio")
      : () => import("./other");
const twoFrames = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

void twoFrames()
  .then(load)
  .catch((error: unknown) => {
    console.error("[studio] could not load", error);
    const note = document.querySelector("[data-opening]");
    if (note) note.textContent = "Hearth could not open. Reload the page to try again.";
  });
