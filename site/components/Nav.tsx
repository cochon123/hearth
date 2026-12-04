"use client";

import { useRef, useState } from "react";
import { gsap, MOTION_OK, ScrollTrigger, useGSAP } from "@/lib/gsap";
import { DOWNLOAD_URL, NAV_LINKS } from "@/lib/site";
import { HearthLogo } from "@/components/logo/HearthLogo";
import { logoIntro } from "@/components/logo/animate";

export function Nav() {
  const root = useRef<HTMLElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const logo = useRef<SVGSVGElement>(null);
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [open, setOpen] = useState(false);

  useGSAP(
    () => {
      const sections = () => Array.from(document.querySelectorAll<HTMLElement>("[data-nav]"));
      const probe = () => {
        const y = 36;
        for (const s of sections()) {
          const r = s.getBoundingClientRect();
          if (r.top <= y && r.bottom > y) {
            setTheme(s.dataset.nav === "light" ? "light" : "dark");
            return;
          }
        }
      };

      let hidden = false;
      ScrollTrigger.create({
        start: 0,
        end: "max",
        onUpdate(self) {
          probe();
          if (bar.current) bar.current.style.transform = `scaleX(${self.progress})`;
          const shouldHide = self.direction === 1 && self.scroll() > 240;
          if (shouldHide !== hidden) {
            hidden = shouldHide;
            gsap.to(root.current, { yPercent: hidden ? -130 : 0, duration: 0.5, ease: "power3.out" });
          }
        },
      });
      probe();

      gsap.matchMedia().add(MOTION_OK, () => {
        gsap.from(root.current, { y: -30, opacity: 0, duration: 1, ease: "power3.out", delay: 0.2 });
        if (logo.current) logoIntro(logo.current, { delay: 0.35 });
      });
    },
    { scope: root },
  );

  const light = theme === "light";

  return (
    <>
      <div className="pointer-events-none fixed inset-x-0 top-0 z-50 h-[2px]">
        <div ref={bar} className="h-full origin-left scale-x-0 bg-gradient-to-r from-clay via-ember to-ember-2" />
      </div>
      <header ref={root} className="fixed inset-x-0 top-3 z-40 px-3 sm:top-4 sm:px-6">
        <div
          className={`mx-auto flex max-w-6xl items-center gap-2 rounded-full border py-2 pr-2 pl-4 backdrop-blur-xl transition-colors duration-500 ${
            light
              ? "border-ink/10 bg-paper/70 text-ink shadow-[0_8px_30px_-12px_rgba(17,23,26,0.25)]"
              : "border-white/10 bg-ink/45 text-paper"
          }`}
        >
          <a href="#top" className="flex items-center gap-2.5" aria-label="Hearth, back to top">
            <HearthLogo ref={logo} className="h-7 w-auto" />
            <span className="translate-y-[1.5px] font-wordmark text-[20px] leading-none">Hearth</span>
          </a>

          <nav className="ml-auto hidden items-center gap-1 md:flex" aria-label="Sections">
            {NAV_LINKS.map((l) => (
              <a
                key={l.href}
                href={l.href}
                className={`rounded-full px-3.5 py-2 text-[13.5px] transition-colors ${
                  light ? "text-ink/65 hover:bg-ink/5 hover:text-ink" : "text-paper/65 hover:bg-white/8 hover:text-paper"
                }`}
              >
                {l.label}
              </a>
            ))}
          </nav>

          <a
            href={DOWNLOAD_URL}
            className="ml-auto rounded-full bg-ember px-4 py-2 text-[13.5px] font-medium text-ink transition-transform duration-300 hover:scale-[1.04] md:ml-2"
          >
            Get Hearth
          </a>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className={`flex h-9 w-9 items-center justify-center rounded-full md:hidden ${light ? "hover:bg-ink/5" : "hover:bg-white/8"}`}
            aria-expanded={open}
            aria-controls="mobile-menu"
            aria-label={open ? "Close menu" : "Open menu"}
          >
            <span className="relative block h-3 w-4">
              <span className={`absolute left-0 h-[1.5px] w-4 bg-current transition-all duration-300 ${open ? "top-1.5 rotate-45" : "top-0"}`} />
              <span className={`absolute left-0 h-[1.5px] w-4 bg-current transition-all duration-300 ${open ? "top-1.5 -rotate-45" : "top-3"}`} />
            </span>
          </button>
        </div>

        <div
          id="mobile-menu"
          className={`mx-auto mt-2 max-w-6xl overflow-hidden rounded-3xl border backdrop-blur-xl transition-all duration-500 md:hidden ${
            open ? "max-h-80 opacity-100" : "pointer-events-none max-h-0 opacity-0"
          } ${light ? "border-ink/10 bg-paper/90 text-ink" : "border-white/10 bg-ink/85 text-paper"}`}
        >
          <nav className="flex flex-col p-2" aria-label="Sections">
            {NAV_LINKS.map((l) => (
              <a key={l.href} href={l.href} onClick={() => setOpen(false)} className="rounded-2xl px-4 py-3 text-[15px]">
                {l.label}
              </a>
            ))}
          </nav>
        </div>
      </header>
    </>
  );
}
