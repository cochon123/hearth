import "@/app/fonts.css";
import "@/app/globals.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { companyPage } from "@/company/page";
import { companyColours } from "@/company/colours";
import { ThemeProvider } from "@/editor/experience/ThemeProvider";
import { choosePlatform } from "@/platform";
import { Root } from "@/shell/Root";
import { companyLayout } from "@/shell/layouts/company";
import { fixLayout } from "@/shell/layouts";

// (boot.ts loads this page only where the company's server wrote what it is about)
const page = companyPage()!;
choosePlatform();
fixLayout(companyLayout(page));

const style = document.createElement("style");
style.dataset.hearthCompanyColours = "";
style.textContent = companyColours(page.company.colors);
document.head.append(style);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider>
      <Root />
    </ThemeProvider>
  </StrictMode>,
);
