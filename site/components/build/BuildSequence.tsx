"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { ScrollTrigger, useGSAP } from "@/lib/gsap";
import { scrollToY } from "@/lib/scroll";
import { HearthLogo } from "@/components/logo/HearthLogo";
import { CHECKS, PHASES, STAGES, SYSTEM_KEYS } from "./phases";
import { PLAN_LABELS } from "./house-model";

const HouseScene = dynamic(() => import("./HouseScene"), { ssr: false });

const PROMPT =
  "A two-bedroom home with an open kitchen, a fireplace, and a bright living room that catches the morning sun.";

function stageAt(p: number) {
  let s = -1;
  STAGES.forEach((st, i) => {
    if (p >= st.at) s = i;
  });
  return s;
}

function systemsLit(p: number) {
  const starts = [PHASES.structure[0], PHASES.plumbing[0], PHASES.electrical[0], PHASES.hvac[0]];
  return starts.filter((s) => p >= s + 0.005).length;
}

export function BuildSequence() {
  const section = useRef<HTMLElement>(null);
  const sticky = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const progress = useRef(0);
  const labels = useRef<(HTMLElement | null)[]>([]);
  const [stage, setStage] = useState(-1);
  const [lit, setLit] = useState(0);
  const [mounted, setMounted] = useState(false);
  const [active, setActive] = useState(false);
  const [compact, setCompact] = useState(false);

  // Start fetching the 3D scene once the page is idle; render only while on screen.
  useEffect(() => {
    setCompact(window.innerWidth < 768);
    const start = () => setMounted(true);
    const idle = window.requestIdleCallback?.(start, { timeout: 1800 }) ?? window.setTimeout(start, 900);
    const io = new IntersectionObserver(([e]) => setActive(Boolean(e?.isIntersecting)), { rootMargin: "20% 0px" });
    if (sticky.current) io.observe(sticky.current);
    return () => {
      if (window.cancelIdleCallback && typeof idle === "number") window.cancelIdleCallback(idle);
      io.disconnect();
    };
  }, []);

  useGSAP(
    () => {
      const el = section.current!;
      ScrollTrigger.create({
        trigger: el,
        start: "top top",
        end: "bottom bottom",
        onUpdate(self) {
          const p = self.progress;
          progress.current = p;
          setStage(stageAt(p));
          setLit(systemsLit(p));
          el.dataset.nav = p > 0.9 ? "dark" : "light";
          if (title.current) {
            const k = Math.min(1, Math.max(0, (p - 0.004) / 0.03));
            title.current.style.opacity = String(1 - k);
            title.current.style.transform = `translateY(${-k * 40}px)`;
            title.current.style.filter = `blur(${k * 8}px)`;
          }
          if (bar.current) bar.current.style.transform = `scaleY(${p})`;
        },
      });
    },
    { scope: section },
  );

  const jumpTo = (at: number) => {
    const el = section.current;
    if (!el) return;
    const top = el.getBoundingClientRect().top + window.scrollY;
    const span = el.offsetHeight - window.innerHeight;
    scrollToY(top + span * (at + 0.012));
  };

  const dark = stage >= STAGES.length - 1;
  const current = STAGES[stage];

  return (
    <section id="build" ref={section} data-nav="light" className="relative h-[760vh] bg-paper" aria-label="Watch Hearth build a house">
      <div ref={sticky} className="sticky top-0 h-[100svh] w-full overflow-hidden">
        <div className="absolute inset-0">
          {mounted && <HouseScene progress={progress} labels={labels} active={active} compact={compact} />}
        </div>

        {/* Plan annotations, positioned by the scene each frame */}
        <div className="pointer-events-none absolute inset-0 z-[5] overflow-hidden" aria-hidden>
          {PLAN_LABELS.map((l, i) => (
            <div
              key={`${l.title}-${i}`}
              ref={(el) => {
                labels.current[i] = el;
              }}
              className="invisible absolute top-0 left-0 will-change-transform"
            >
              {l.kind === "room" ? (
                <div className="text-center font-mono leading-tight whitespace-nowrap text-ink">
                  <div className="text-[10px] font-medium tracking-[0.14em] uppercase sm:text-[11px]">{l.title}</div>
                  {l.sub && <div className="text-[9px] text-ink/55 sm:text-[10px]">{l.sub}</div>}
                </div>
              ) : (
                <div className="rounded-full border border-ink/20 bg-paper/90 px-2 py-0.5 font-mono text-[10px] whitespace-nowrap text-ink/70">
                  {l.title}
                </div>
              )}
            </div>
          ))}
        </div>

        {/* Opening title, dissolves as the pen starts drawing */}
        <div
          ref={title}
          className="pointer-events-none absolute inset-x-0 top-[16%] z-10 px-6 text-center will-change-transform lg:top-[14%] lg:pl-[30%]"
        >
          <p className="font-mono text-[11px] tracking-[0.3em] text-clay uppercase">01 · Watch it build</p>
          <h2 className="mx-auto mt-4 max-w-3xl font-serif text-[clamp(2.4rem,6vw,5.2rem)] leading-[0.95] text-balance text-ink">
            One sentence in. <em className="text-clay">A whole house</em> out.
          </h2>
          <p className="mx-auto mt-5 max-w-md text-sm text-ink/60 sm:text-base">Keep scrolling. This is the real sequence Hearth follows.</p>
        </div>

        {/* Conversation — desktop */}
        <aside className="pointer-events-auto absolute top-24 bottom-8 left-6 z-20 hidden w-[372px] flex-col xl:left-10 lg:flex">
          <div
            className={`flex max-h-full flex-col overflow-hidden rounded-[28px] border shadow-[0_30px_80px_-30px_rgba(17,23,26,0.35)] backdrop-blur-xl transition-colors duration-700 ${
              dark ? "border-white/10 bg-ink-2/80 text-paper" : "border-ink/10 bg-white/75 text-ink"
            }`}
          >
            <header className={`flex items-center gap-3 border-b px-5 py-4 ${dark ? "border-white/10" : "border-ink/8"}`}>
              <HearthLogo className="h-7 w-auto" />
              <div className="min-w-0 flex-1">
                <p className="font-wordmark text-[17px] leading-none">Hearth</p>
                <p className={`mt-1 truncate text-[11px] ${dark ? "text-paper/50" : "text-ink/45"}`}>Willow Lane house</p>
              </div>
              <span className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] ${dark ? "bg-white/8 text-paper/70" : "bg-ink/5 text-ink/60"}`}>
                <span className={`h-1.5 w-1.5 rounded-full ${dark ? "bg-emerald-400" : "bg-ember animate-pulse"}`} />
                {dark ? "Ready" : "Designing"}
              </span>
            </header>

            <div className="hide-scrollbar flex min-h-0 flex-1 flex-col-reverse overflow-y-auto px-5 py-5">
              <div className="flex flex-col gap-3">
                <div className="ml-8 self-end rounded-2xl rounded-br-md bg-ink px-4 py-3 text-[14px] leading-relaxed text-paper">
                  {PROMPT}
                </div>
                {STAGES.map((s, i) =>
                  i <= stage ? (
                    <Message key={s.label} text={s.message} working={i === stage && !dark} dark={dark} />
                  ) : null,
                )}
                {stage >= 4 && (
                  <div className="flex flex-wrap gap-1.5 pl-9">
                    {SYSTEM_KEYS.map((s, i) => (
                      <span
                        key={s.key}
                        className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] transition-all duration-500 ${
                          i < lit
                            ? dark
                              ? "border-white/15 bg-white/5 text-paper"
                              : "border-ink/15 bg-white text-ink"
                            : "border-transparent opacity-30"
                        }`}
                      >
                        <span className="h-2 w-2 rounded-full" style={{ background: s.color }} />
                        {s.label}
                      </span>
                    ))}
                  </div>
                )}
                {dark && <Checklist />}
              </div>
            </div>

            <footer className={`border-t px-4 py-3 ${dark ? "border-white/10" : "border-ink/8"}`}>
              <div className={`rounded-2xl border px-4 py-3 text-[13px] ${dark ? "border-white/10 text-paper/40" : "border-ink/10 text-ink/40"}`}>
                Ask Hearth to change the house…
              </div>
            </footer>
          </div>
        </aside>

        {/* Conversation — phones and tablets */}
        <div className="pointer-events-none absolute inset-x-3 bottom-3 z-20 lg:hidden">
          <div
            className={`rounded-3xl border p-4 shadow-[0_20px_60px_-25px_rgba(17,23,26,0.45)] backdrop-blur-xl transition-colors duration-700 ${
              dark ? "border-white/10 bg-ink-2/85 text-paper" : "border-ink/10 bg-white/85 text-ink"
            }`}
          >
            <p className={`line-clamp-2 text-[12px] leading-snug ${dark ? "text-paper/55" : "text-ink/50"}`}>“{PROMPT}”</p>
            <div className="mt-3 flex items-start gap-2.5">
              <HearthLogo className="mt-0.5 h-6 w-auto shrink-0" />
              <p key={stage} className="animate-[fadeUp_.5s_var(--ease-out-expo)] text-[14px] leading-snug">
                {current ? current.message : "Reading your request…"}
              </p>
            </div>
            <div className="mt-3 flex gap-1">
              {STAGES.map((s, i) => (
                <span key={s.label} className={`h-1 flex-1 rounded-full transition-colors duration-500 ${i <= stage ? "bg-ember" : dark ? "bg-white/15" : "bg-ink/10"}`} />
              ))}
            </div>
          </div>
        </div>

        {/* Stage rail */}
        <nav aria-label="Build stages" className="absolute top-1/2 right-6 z-20 hidden -translate-y-1/2 lg:block xl:right-10">
          <div className="relative flex flex-col gap-5 pl-5">
            <div className={`absolute top-1 bottom-1 left-0 w-px ${dark ? "bg-white/15" : "bg-ink/12"}`} />
            <div ref={bar} className="absolute top-1 bottom-1 left-0 w-px origin-top scale-y-0 bg-ember" />
            {STAGES.map((s, i) => (
              <button
                key={s.label}
                onClick={() => jumpTo(s.at)}
                className={`group flex items-center gap-3 text-left font-mono text-[11px] tracking-[0.18em] uppercase transition-colors duration-500 ${
                  i === stage ? (dark ? "text-paper" : "text-ink") : dark ? "text-paper/35 hover:text-paper/70" : "text-ink/35 hover:text-ink/70"
                }`}
              >
                <span className="text-[10px] opacity-60">0{i + 1}</span>
                {s.label}
                <span className={`h-1.5 w-1.5 rounded-full bg-ember transition-transform duration-500 ${i === stage ? "scale-100" : "scale-0"}`} />
              </button>
            ))}
          </div>
        </nav>
      </div>
    </section>
  );
}

function Message({ text, working, dark }: { text: string; working: boolean; dark: boolean }) {
  return (
    <div className="flex animate-[fadeUp_.6s_var(--ease-out-expo)] items-start gap-2.5">
      <HearthLogo className="mt-0.5 h-6 w-auto shrink-0" />
      <div className="min-w-0">
        <p className={`text-[14px] leading-relaxed ${dark ? "text-paper/90" : "text-ink/85"}`}>{text}</p>
        <p className={`mt-1 font-mono text-[10px] tracking-[0.16em] uppercase ${working ? "text-clay" : dark ? "text-paper/35" : "text-ink/35"}`}>
          {working ? (
            <span className="inline-flex items-center gap-1.5">
              Working
              <span className="inline-flex gap-0.5">
                {[0, 1, 2].map((i) => (
                  <span key={i} className="h-1 w-1 animate-bounce rounded-full bg-current" style={{ animationDelay: `${i * 120}ms` }} />
                ))}
              </span>
            </span>
          ) : (
            "Done"
          )}
        </p>
      </div>
    </div>
  );
}

function Checklist() {
  return (
    <div className="ml-9 animate-[fadeUp_.6s_var(--ease-out-expo)] rounded-2xl border border-white/10 bg-white/5 p-4">
      <div className="flex items-baseline justify-between">
        <p className="font-serif text-2xl text-paper">0 issues</p>
        <p className="font-mono text-[10px] tracking-[0.16em] text-emerald-300/80 uppercase">Ready to build</p>
      </div>
      <ul className="mt-3 space-y-1.5">
        {CHECKS.map((c, i) => (
          <li
            key={c}
            className="flex animate-[fadeUp_.5s_var(--ease-out-expo)_both] items-center gap-2 text-[12.5px] text-paper/75"
            style={{ animationDelay: `${120 + i * 90}ms` }}
          >
            <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0 text-emerald-300" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M3.5 8.5l3 3 6-7" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            {c}
          </li>
        ))}
      </ul>
    </div>
  );
}
