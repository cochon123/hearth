import type { CompanyPage } from "@/company/page";
import { cn } from "@/lib/cn";
import type { ActionId } from "@/shell/actions";
import type { Brand, Layout } from "@/shell/layout";
import { simpleLayout } from "./simple";

/**
 * What a company's client does not do that Simple's person does: choose Simple or Architect, keep a library of houses (back it up, bring houses back), and save, open or print copies of the
 * house. The client looks at the company's plan, asks for changes, and (next) sends the result to the company.
 */
const LEFT_OUT: readonly ActionId[] = [
  "view.library",
  "start.choose-layout",
  "settings.layout",
  "settings.backup",
  "command.save-copy",
  "command.open-copy",
  "command.print",
  "export.hearth",
  "export.svg",
  "export.csv",
  "export.print",
];

/** The company's mark: its logo as the company gave it (a wordmark keeps its width), or its initial where it gave none. */
function companyBrand(page: CompanyPage): Brand {
  const { name, logo, colors } = page.company;
  function Mark({ size, className, alt = "" }: { size: number; className?: string; alt?: string }) {
    if (!logo) {
      return (
        <span
          role={alt ? "img" : undefined}
          aria-label={alt || undefined}
          aria-hidden={alt ? undefined : true}
          className={cn("inline-grid shrink-0 place-items-center rounded-md font-heading font-medium text-white", className)}
          style={{ width: size, height: size, fontSize: size * 0.5, background: colors.primary }}
        >
          {name.slice(0, 1).toUpperCase()}
        </span>
      );
    }
    return (
      <img
        src={logo.url}
        alt={alt}
        className={cn("object-contain", className)}
        style={logo.wide ? { height: size * 0.75, width: "auto", maxWidth: "min(100%, 18rem)" } : { width: size, height: size }}
        decoding="async"
      />
    );
  }
  return { Mark, name, markSaysName: Boolean(logo?.wide) };
}

/**
 * A company's own Hearth, for its clients (step 7): Simple's arrangement, profile and actions, with the company's mark and name where Hearth's are, no library (the page is one plan, the
 * client's copy of it), no plan check under the house, and the company's actions (docs/rebuild/step6-layouts.md, 2.1).
 */
export function companyLayout(page: CompanyPage): Layout {
  return {
    ...simpleLayout,
    id: "company",
    arrangement: { ...simpleLayout.arrangement, planCheck: "none" },
    slots: { brand: companyBrand(page), primary: null },
    actions: new Set([...simpleLayout.actions].filter((id) => !LEFT_OUT.includes(id))),
    // (the company's plan is what the page is for: it shows at once, with the conversation beside it)
    profile: { ...simpleLayout.profile, revealChatOnStart: () => true, showHouseOnStart: () => true },
  };
}
