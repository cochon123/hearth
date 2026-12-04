"use client";

import { useEffect, useRef } from "react";
import { gsap, MOTION_OK, useGSAP } from "@/lib/gsap";
import { DOWNLOAD_URL } from "@/lib/site";
import { HearthLogo } from "@/components/logo/HearthLogo";
import { logoIntro } from "@/components/logo/animate";
import { DOOR_ORIGIN } from "@/components/logo/paths";
import { EmberField } from "./EmberField";

const LINE_ONE = ["Talk", "your", "house"];

export function Hero() {
  const section = useRef<HTMLElement>(null);
  const stickyEl = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const zoom = useRef<HTMLDivElement>(null);
  const tilt = useRef<HTMLDivElement>(null);
  const chimney = useRef<Element | null>(null);

  useEffect(() => {
    chimney.current = svg.current?.querySelector('[data-part="mouth"]') ?? null;
  }, []);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add(MOTION_OK, () => {
        const logo = svg.current!;
        logoIntro(logo, { delay: 0.25 });

        gsap.from(".hero-word", { yPercent: 115, rotate: 4, duration: 1.2, ease: "expo.out", stagger: 0.07, delay: 1.35 });
        gsap.from(".hero-fade", { opacity: 0, y: 18, duration: 1, ease: "power3.out", stagger: 0.1, delay: 1.9 });
        gsap.from(".hero-glow", { opacity: 0, scale: 0.6, duration: 2.4, ease: "power2.out", delay: 1.4 });
        gsap.from(".hero-floor", { opacity: 0, duration: 2, ease: "power1.out", delay: 0.6 });

        // Pointer: tilt the complete mark for depth.
        const rx = gsap.quickTo(tilt.current, "rotationX", { duration: 1, ease: "power3" });
        const ry = gsap.quickTo(tilt.current, "rotationY", { duration: 1, ease: "power3" });
        const onMove = (e: PointerEvent) => {
          if (e.pointerType !== "mouse") return;
          const nx = (e.clientX / window.innerWidth) * 2 - 1;
          const ny = (e.clientY / window.innerHeight) * 2 - 1;
          ry(nx * 16);
          rx(-ny * 10);
        };
        window.addEventListener("pointermove", onMove);

        // Scroll: the copy lifts away, the lit door slides to centre and we fly through it.
        const toCentre = () => {
          const frame = stickyEl.current!.getBoundingClientRect();
          const stage = zoom.current!.parentElement!.getBoundingClientRect();
          return {
            x: frame.width / 2 - (stage.left - frame.left + stage.width * DOOR_ORIGIN.x),
            y: frame.height / 2 - (stage.top - frame.top + stage.height * DOOR_ORIGIN.y),
          };
        };
        const tl = gsap.timeline({
          scrollTrigger: {
            trigger: section.current,
            start: "top top",
            end: "bottom bottom",
            scrub: 0.8,
            invalidateOnRefresh: true,
          },
        });
        tl.to(".hero-copy", { y: -140, opacity: 0, filter: "blur(14px)", ease: "power1.in", duration: 0.32 }, 0)
          .to(".hero-hint", { opacity: 0, duration: 0.06 }, 0)
          .to(".hero-floor", { opacity: 0, yPercent: 20, duration: 0.5 }, 0)
          .to(zoom.current, { x: () => toCentre().x, y: () => toCentre().y, ease: "power2.inOut", duration: 0.5 }, 0.02)
          .to(zoom.current, { scale: 48, ease: "power3.in", duration: 0.9 }, 0.06)
          .to(".hero-glow", { scale: 3.2, opacity: 1, ease: "power2.in", duration: 0.9 }, 0.06)
          .to(".hero-embers", { opacity: 0, duration: 0.3 }, 0.55)
          .to(".hero-flash", { opacity: 1, ease: "power1.in", duration: 0.2 }, 0.8);

        return () => window.removeEventListener("pointermove", onMove);
      });
    },
    { scope: section },
  );

  return (
    <section ref={section} id="top" data-nav="dark" className="relative h-[240vh] bg-ink motion-reduce:h-[100svh]" aria-label="Hearth">
      <div ref={stickyEl} className="grain sticky top-0 h-[100svh] w-full overflow-hidden">
        {/* Atmosphere */}
        <div className="hero-glow pointer-events-none absolute top-[34%] left-1/2 h-[70vmin] w-[70vmin] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(circle,rgba(255,138,61,0.28)_0%,rgba(255,138,61,0.08)_40%,transparent_70%)]" />
        <div className="hero-floor pointer-events-none absolute inset-x-0 bottom-0 h-[55%] [perspective:700px]">
          <div className="drafting-grid-dark absolute inset-x-[-50%] top-0 bottom-[-40%] origin-top [transform:rotateX(68deg)] [mask-image:linear-gradient(to_bottom,transparent,black_30%,black_60%,transparent)]" />
        </div>
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_40%,rgba(8,11,13,0.75)_100%)]" />
        <EmberField source={chimney} className="hero-embers pointer-events-none absolute inset-0 h-full w-full" />

        <div className="relative z-10 flex h-full flex-col items-center justify-center px-5 pt-16 pb-10 text-center">
          {/* The mark */}
          <div className="[perspective:900px]">
            <div
              ref={zoom}
              className="w-[clamp(150px,min(24vh,40vw),290px)]"
              style={{ transformOrigin: `${DOOR_ORIGIN.x * 100}% ${DOOR_ORIGIN.y * 100}%` }}
            >
              <div ref={tilt} className="[transform-style:preserve-3d]">
                <HearthLogo ref={svg} className="block h-auto w-full drop-shadow-[0_30px_60px_rgba(0,0,0,0.45)]" />
              </div>
            </div>
          </div>

          <div className="hero-copy mt-[clamp(1rem,3.5vh,2.5rem)] flex flex-col items-center will-change-transform">
            <p className="hero-fade mb-4 font-mono text-[11px] tracking-[0.32em] text-ember-2/80 uppercase">The AI architect for everyone</p>
            <h1 className="font-serif text-[clamp(2.9rem,min(10vw,12vh),8.4rem)] leading-[0.9] tracking-[-0.015em] text-paper">
              <span className="block overflow-hidden pb-[0.08em]">
                {LINE_ONE.map((w) => (
                  <span key={w} className="hero-word mr-[0.22em] inline-block last:mr-0">
                    {w}
                  </span>
                ))}
              </span>
              <span className="-mt-[0.08em] block overflow-hidden pb-[0.14em]">
                <span className="hero-word inline-block bg-gradient-to-r from-ember-2 via-ember to-clay-2 bg-clip-text pr-[0.08em] italic text-transparent">
                  into being.
                </span>
              </span>
            </h1>
            <p className="hero-fade mt-4 max-w-[36rem] text-[15px] leading-relaxed text-pretty text-paper/65 sm:text-[17px]">
              Describe the home you imagine. Hearth draws the rooms, raises the walls, runs the pipes and wiring, and checks
              every rule until the plans are ready to build.
            </p>
            <div className="hero-fade mt-7 flex flex-col items-center gap-3 sm:flex-row">
              <a
                href={DOWNLOAD_URL}
                className="group relative inline-flex items-center gap-2 overflow-hidden rounded-full bg-ember px-6 py-3.5 text-[15px] font-medium text-ink shadow-[0_10px_40px_-8px_rgba(255,138,61,0.7)] transition-transform duration-300 hover:scale-[1.03]"
              >
                <span className="absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/45 to-transparent transition-transform duration-700 group-hover:translate-x-full" />
                Download Hearth
                <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <path d="M8 2.5v8m0 0L4.5 7M8 10.5 11.5 7M3 13.5h10" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </a>
              <a
                href="#build"
                className="inline-flex items-center gap-2 rounded-full border border-white/15 px-6 py-3.5 text-[15px] text-paper/85 transition-colors hover:border-white/35 hover:text-paper"
              >
                Watch it build a house
              </a>
            </div>
          </div>
        </div>

        <div className="hero-hint pointer-events-none absolute bottom-5 left-1/2 z-10 hidden -translate-x-1/2 flex-col items-center gap-2 text-paper/40 [@media(min-height:700px)]:flex">
          <span className="font-mono text-[10px] tracking-[0.3em] uppercase">Scroll to step inside</span>
          <span className="relative h-10 w-px overflow-hidden bg-white/10">
            <span className="absolute inset-x-0 top-0 h-1/2 animate-[scrollHint_1.8s_ease-in-out_infinite] bg-ember" />
          </span>
        </div>

        <div className="hero-flash pointer-events-none absolute inset-0 z-30 bg-paper opacity-0" />
      </div>
    </section>
  );
}
