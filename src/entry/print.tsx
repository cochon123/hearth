import "@/app/fonts.css";
import "@/app/globals.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "@/editor/experience/ThemeProvider";
import PrintPage from "./PrintPage";

// The print preview stands alone: it does not load the studio.
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider>
      <PrintPage />
    </ThemeProvider>
  </StrictMode>,
);
