"use client";

import { useEffect, useRef } from "react";
import { gsap, MOTION_OK, ScrollTrigger, useGSAP } from "@/lib/gsap";
import { DOWNLOAD_URL, NAV_LINKS } from "@/lib/site";
import { HearthLogo } from "@/components/logo/HearthLogo";
import { logoIntro } from "@/components/logo/animate";
import { EmberField } from "@/components/hero/EmberField";

export function FinalCta() {
  const root = useRef<HTMLElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const chimney = useRef<Element | null>(null);

  useEffect(() => {
    chimney.current = svg.current?.querySelector('[data-part="mouth"]') ?? null;
  }, []);

  useGSAP(
    () => {
      gsap.matchMedia().add(MOTION_OK, () => {
        const intro = logoIntro(svg.current!, { paused: true });
        ScrollTrigger.create({
          trigger: root.current,
          start: "top 65%",
          onEnter: () => intro.restart(),
          onEnterBack: () => intro.restart(),
        });
        gsap.from(".cta-rise", {
          y: 40,
          opacity: 0,
          stagger: 0.1,
          duration: 1.1,
          ease: "power3.out",
          scrollTrigger: { trigger: root.current, start: "top 55%" },
        });
        gsap.fromTo(
          ".cta-glow",
          { scale: 0.6, opacity: 0.3 },
          { scale: 1.15, opacity: 1, ease: "none", scrollTrigger: { trigger: root.current, start: "top bottom", end: "center center", scrub: true } },
        );
      });
    },
    { scope: root },
  );

  return (
    <section id="download" ref={root} data-nav="dark" className="grain relative overflow-hidden bg-ink" aria-label="Get Hearth">
      <div className="cta-glow pointer-events-none absolute top-[38%] left-1/2 h-[90vmin] w-[90vmin] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(circle,rgba(255,138,61,0.26),rgba(255,138,61,0.06)_45%,transparent_70%)]" />
      <EmberField source={chimney} className="pointer-events-none absolute inset-0 h-full w-full" />

      <div className="relative mx-auto flex min-h-[100svh] max-w-5xl flex-col items-center justify-center px-6 py-32 text-center">
        <HearthLogo ref={svg} className="h-auto w-[clamp(120px,18vh,190px)] drop-shadow-[0_30px_60px_rgba(0,0,0,0.5)]" />
        <h2 className="cta-rise mt-10 font-serif text-[clamp(2.8rem,8vw,7rem)] leading-[0.92] text-balance text-paper">
          Your home starts <em className="bg-gradient-to-r from-ember-2 to-ember bg-clip-text pr-[0.06em] text-transparent">with a sentence.</em>
        </h2>
        <p className="cta-rise mt-6 max-w-lg text-[16px] leading-relaxed text-paper/60 sm:text-[17px]">
          No drafting skills. No jargon. Tell Hearth about the home you want and watch it become something you can build.
        </p>
        <div className="cta-rise mt-9 flex w-full flex-col items-stretch justify-center gap-3 sm:w-auto sm:flex-row sm:items-center">
          <a
            href={DOWNLOAD_URL}
            className="group inline-flex items-center justify-center gap-2.5 rounded-full bg-ember px-6 py-3.5 text-[15px] font-medium text-ink shadow-[0_10px_40px_-8px_rgba(255,138,61,0.7)] transition-transform duration-300 hover:scale-[1.03]"
          >
            <svg viewBox="0 0 16 16" className="h-4 w-4" fill="currentColor" aria-hidden>
              <path d="M1 2.8 6.6 2v5.4H1zM7.3 1.9 15 .8v6.6H7.3zM1 8.1h5.6v5.4L1 12.7zM7.3 8.1H15v6.6l-7.7-1.1z" />
            </svg>
            Download for Windows
          </a>
          <a
            href={DOWNLOAD_URL}
            className="inline-flex items-center justify-center gap-2.5 rounded-full border border-white/15 bg-white/5 px-6 py-3.5 text-[15px] text-paper transition-colors hover:border-white/35"
          >
            <svg viewBox="0 0 16 16" className="h-4 w-4" aria-hidden>
              <path
                fill="currentColor"
                d="M8 1.2c-1.7 0-2.6 1.5-2.6 3.3 0 1-.4 1.7-1.1 2.8C3.5 8.6 2.8 10 3 11.4c.1.8.6 1.3 1.2 1.6l-.9.9c-.3.3-.1.8.3.8h2.3c.5 0 .9-.3 1-.7L7 13.6h2l.1.4c.1.4.5.7 1 .7h2.3c.4 0 .6-.5.3-.8l-.9-.9c.6-.3 1.1-.8 1.2-1.6.2-1.4-.5-2.8-1.3-4.1-.7-1.1-1.1-1.8-1.1-2.8 0-1.8-.9-3.3-2.6-3.3z"
              />
              <ellipse cx="8" cy="10.2" rx="2.4" ry="2.9" fill="#1a2226" />
              <circle cx="7.1" cy="4.4" r=".55" fill="#1a2226" />
              <circle cx="8.9" cy="4.4" r=".55" fill="#1a2226" />
              <path d="M7.2 5.6h1.6L8 6.6z" fill="#FFC36B" />
            </svg>
            Download for Linux
          </a>
        </div>
        <p className="cta-rise mt-5 text-[13px] text-paper/40">Also runs in your browser. Sign in with ChatGPT and start talking.</p>
      </div>

      <footer className="relative border-t border-white/8">
        <div className="mx-auto flex max-w-6xl flex-col gap-8 px-6 py-10 sm:flex-row sm:items-center sm:justify-between sm:px-10">
          <div className="flex items-center gap-3">
            <HearthLogo className="h-8 w-auto" />
            <div>
              <p className="font-wordmark text-[20px] leading-none text-paper">Hearth</p>
              <p className="mt-1 text-[12px] text-paper/40">The AI architect for everyone.</p>
            </div>
          </div>
          <nav className="flex flex-wrap gap-x-6 gap-y-2 text-[13px] text-paper/50" aria-label="Footer">
            {NAV_LINKS.map((l) => (
              <a key={l.href} href={l.href} className="transition-colors hover:text-paper">
                {l.label}
              </a>
            ))}
          </nav>
          <p className="text-[12px] text-paper/30">© {new Date().getFullYear()} Hearth</p>
        </div>
      </footer>
    </section>
  );
}
