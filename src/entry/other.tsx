import "@/app/fonts.css";
import "@/app/globals.css";
import { StrictMode, Suspense, lazy } from "react";
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "@/editor/experience/ThemeProvider";

// The studies the developers use (only in a development build, served by Vite); anything else is not a page of Hearth.
const ExploreStudy = lazy(() => import("@/explore/qa/StudyLoader").then((m) => ({ default: () => <m.StudyLoader /> })));
const ExploreHouseStudy = lazy(() => import("@/explore/qa/StudyLoader").then((m) => ({ default: () => <m.StudyLoader house /> })));
const SceneStudy = lazy(() => import("./SceneStudy").then((m) => ({ default: m.SceneStudy })));

function NotFound() {
  return (
    <div className="flex min-h-dvh items-center justify-center px-6 text-center text-sm text-muted-foreground" role="status">
      <p>That page isn’t part of Hearth.</p>
    </div>
  );
}

function pageFor(pathname: string) {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (process.env.NODE_ENV === "development") {
    if (path === "/explore-study") return <ExploreStudy />;
    if (path === "/explore-study/house") return <ExploreHouseStudy />;
    if (path === "/scene-study") return <SceneStudy />;
  }
  return <NotFound />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider>
      <Suspense fallback={null}>{pageFor(window.location.pathname)}</Suspense>
    </ThemeProvider>
  </StrictMode>,
);
