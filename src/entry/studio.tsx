import "@/app/fonts.css";
import "@/app/globals.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "@/editor/experience/ThemeProvider";
import { Root } from "@/shell/Root";
import { choosePlatform } from "@/platform";

choosePlatform();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider>
      <Root />
    </ThemeProvider>
  </StrictMode>,
);
