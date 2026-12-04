"use client";

import { useEffect, useRef, useState } from "react";
import { gsap, MOTION_OK, useGSAP } from "@/lib/gsap";
import { HearthLogo } from "@/components/logo/HearthLogo";

type Msg = { from: "you" | "hearth"; text: string };
type Step = { label: string; done: boolean };
type Plan = { bedroom: boolean; island: boolean };

const SCRIPT: { ask: string; steps: string[]; reply: string; change: keyof Plan }[] = [
  {
    ask: "Add a third bedroom, 3.5 by 4 metres, next to the second one.",
    steps: ["Placing the room", "Adding an east window", "Checking the rules"],
    reply: "Added Bedroom 3 — 14 m², with an east window for morning light. Everything still checks out.",
    change: "bedroom",
  },
  {
    ask: "Make the kitchen island longer.",
    steps: ["Stretching the island", "Keeping space to walk around"],
    reply: "Done. The island is 2.8 m now, with 1.1 m clear on every side.",
    change: "island",
  },
];

const EMPTY: Plan = { bedroom: false, island: false };

/** Plays the conversation while the section is on screen. */
function useConversation(running: boolean) {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [draft, setDraft] = useState("");
  const [steps, setSteps] = useState<Step[]>([]);
  const [plan, setPlan] = useState<Plan>(EMPTY);

  useEffect(() => {
    if (!running) return;
    let alive = true;
    const wait = (ms: number) =>
      new Promise<void>((resolve, reject) => setTimeout(() => (alive ? resolve() : reject(new Error("stopped"))), ms));

    const run = async () => {
      for (;;) {
        setMessages([]);
        setPlan(EMPTY);
        setSteps([]);
        await wait(900);
        for (const turn of SCRIPT) {
          for (let i = 1; i <= turn.ask.length; i++) {
            setDraft(turn.ask.slice(0, i));
            await wait(28 + Math.random() * 40);
          }
          await wait(450);
          setDraft("");
          setMessages((m) => [...m, { from: "you", text: turn.ask }]);
          await wait(500);
          for (let s = 0; s < turn.steps.length; s++) {
            setSteps(turn.steps.map((label, j) => ({ label, done: j < s })));
            if (s === 0) setPlan((p) => ({ ...p, [turn.change]: true }));
            await wait(1000);
          }
          setSteps(turn.steps.map((label) => ({ label, done: true })));
          await wait(600);
          setSteps([]);
          setMessages((m) => [...m, { from: "hearth", text: turn.reply }]);
          await wait(2600);
        }
        await wait(2200);
      }
    };
    run().catch(() => {});
    return () => {
      alive = false;
    };
  }, [running]);

  return { messages, draft, steps, plan };
}

export function StudioShowcase() {
  const root = useRef<HTMLElement>(null);
  const mock = useRef<HTMLDivElement>(null);
  const [chrome, setChrome] = useState<"desktop" | "browser">("desktop");
  const [auto, setAuto] = useState(true);
  const [inView, setInView] = useState(false);
  const convo = useConversation(inView);

  useEffect(() => {
    const io = new IntersectionObserver(([e]) => setInView(Boolean(e?.isIntersecting)), { threshold: 0.25 });
    if (mock.current) io.observe(mock.current);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!auto || !inView) return;
    const t = setInterval(() => setChrome((c) => (c === "desktop" ? "browser" : "desktop")), 6500);
    return () => clearInterval(t);
  }, [auto, inView]);

  useGSAP(
    () => {
      gsap.matchMedia().add(MOTION_OK, () => {
        gsap.fromTo(
          mock.current,
          { rotateX: 34, scale: 0.84, y: 80 },
          {
            rotateX: 0,
            scale: 1,
            y: 0,
            ease: "none",
            scrollTrigger: { trigger: mock.current, start: "top bottom", end: "top 18%", scrub: 0.6 },
          },
        );
        gsap.utils.toArray<HTMLElement>("[data-speed]").forEach((el) => {
          gsap.to(el, {
            y: () => -Number(el.dataset.speed) * 120,
            ease: "none",
            scrollTrigger: { trigger: root.current, start: "top bottom", end: "bottom top", scrub: true },
          });
        });
        gsap.from(".studio-head > *", {
          y: 30,
          opacity: 0,
          stagger: 0.1,
          duration: 1,
          ease: "power3.out",
          scrollTrigger: { trigger: ".studio-head", start: "top 80%" },
        });
      });
    },
    { scope: root },
  );

  return (
    <section id="studio" ref={root} data-nav="light" className="relative overflow-hidden bg-paper py-28 sm:py-36" aria-label="The studio">
      <div className="studio-head mx-auto max-w-3xl px-6 text-center">
        <p className="font-mono text-[11px] tracking-[0.3em] text-clay uppercase">04 · The studio</p>
        <h2 className="mt-5 font-serif text-[clamp(2.6rem,6.4vw,5.4rem)] leading-[0.95] text-balance text-ink">
          Talk. Look. <em className="text-clay">Change your mind.</em>
        </h2>
        <p className="mx-auto mt-6 max-w-xl text-[16px] leading-relaxed text-ink/60 sm:text-[17px]">
          Ask for a bigger kitchen, a second floor or a cheaper roof. The plan, the 3D view and the price follow along — in a
          studio that feels calm, not technical.
        </p>
        <div className="mt-8 inline-flex rounded-full border border-ink/10 bg-white/70 p-1 text-[13px]" role="tablist" aria-label="Where you use Hearth">
          {(["desktop", "browser"] as const).map((c) => (
            <button
              key={c}
              role="tab"
              aria-selected={chrome === c}
              onClick={() => {
                setAuto(false);
                setChrome(c);
              }}
              className={`relative rounded-full px-4 py-1.5 transition-colors duration-300 ${chrome === c ? "text-paper" : "text-ink/55 hover:text-ink"}`}
            >
              {chrome === c && <span className="absolute inset-0 -z-0 rounded-full bg-ink" />}
              <span className="relative">{c === "desktop" ? "On your desktop" : "In your browser"}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="relative mx-auto mt-14 max-w-6xl px-3 [perspective:1600px] sm:px-6">
        {/* Floating notes */}
        <div data-speed="1.2" className="pointer-events-none absolute -top-6 -left-2 z-20 hidden rotate-[-4deg] lg:block">
          <Note>Plain words in, drawings out</Note>
        </div>
        <div data-speed="2" className="pointer-events-none absolute top-[58%] -right-6 z-20 hidden rotate-[3deg] lg:block">
          <Note>Every change is checked</Note>
        </div>
        <div data-speed="0.7" className="pointer-events-none absolute -bottom-12 left-[46%] z-20 hidden rotate-[2deg] lg:block">
          <Note>Looks the same everywhere</Note>
        </div>

        <div ref={mock} className="origin-[50%_0%] will-change-transform [transform-style:preserve-3d]">
          <div className="overflow-hidden rounded-[18px] border border-ink/12 bg-white shadow-[0_60px_120px_-40px_rgba(17,23,26,0.45),0_0_0_1px_rgba(255,255,255,0.6)_inset] sm:rounded-[22px]">
            <Chrome kind={chrome} />
            <AppFrame {...convo} />
          </div>
        </div>
      </div>
    </section>
  );
}

function Note({ children }: { children: React.ReactNode }) {
  return (
    <span className="flex items-center gap-2 rounded-full border border-ink/10 bg-white px-4 py-2 text-[13px] text-ink/75 shadow-[0_15px_40px_-15px_rgba(17,23,26,0.3)]">
      <span className="h-1.5 w-1.5 rounded-full bg-ember" />
      {children}
    </span>
  );
}

function Chrome({ kind }: { kind: "desktop" | "browser" }) {
  return (
    <div className="relative h-10 border-b border-ink/8 bg-[#F7F5F2]">
      <div className={`absolute inset-0 flex items-center px-3 transition-all duration-500 ${kind === "desktop" ? "opacity-100" : "pointer-events-none -translate-y-2 opacity-0"}`}>
        <HearthLogo className="h-4 w-auto" />
        <span className="ml-2 text-[12px] text-ink/60">Hearth</span>
        <div className="ml-auto flex items-center gap-4 text-ink/40">
          <span className="h-px w-2.5 bg-current" />
          <span className="h-2.5 w-2.5 border border-current" />
          <svg viewBox="0 0 10 10" className="h-2.5 w-2.5" stroke="currentColor" strokeWidth="1.2">
            <path d="M1 1l8 8M9 1 1 9" />
          </svg>
        </div>
      </div>
      <div className={`absolute inset-0 flex items-center gap-3 px-3 transition-all duration-500 ${kind === "browser" ? "opacity-100" : "pointer-events-none translate-y-2 opacity-0"}`}>
        <div className="flex gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-ink/12" />
          <span className="h-2.5 w-2.5 rounded-full bg-ink/12" />
          <span className="h-2.5 w-2.5 rounded-full bg-ink/12" />
        </div>
        <div className="mx-auto flex h-6 w-full max-w-sm items-center gap-2 rounded-full bg-white px-3 text-[11.5px] text-ink/50 ring-1 ring-ink/8">
          <svg viewBox="0 0 12 12" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.2">
            <rect x="2.5" y="5.5" width="7" height="5" rx="1" />
            <path d="M4 5.5V4a2 2 0 0 1 4 0v1.5" />
          </svg>
          Hearth · Willow Lane house
        </div>
        <span className="w-10" />
      </div>
    </div>
  );
}

function AppFrame({ messages, draft, steps, plan }: ReturnType<typeof useConversation>) {
  return (
    <div className="flex h-[min(78svh,640px)] flex-col text-ink sm:h-[600px]">
      {/* Top bar */}
      <div className="flex h-12 shrink-0 items-center gap-3 border-b border-ink/8 px-3 sm:px-4">
        <HearthLogo className="h-6 w-auto" />
        <span className="translate-y-[1.5px] font-wordmark text-[17px] leading-none">Hearth</span>
        <span className="hidden h-4 w-px bg-ink/10 sm:block" />
        <span className="hidden truncate text-[13px] text-ink/55 sm:block">Willow Lane house</span>
        <div className="mx-auto hidden rounded-full bg-ink/[0.04] p-0.5 text-[12px] md:flex">
          <span className="rounded-full bg-white px-3 py-1 shadow-sm">Plan</span>
          <span className="px-3 py-1 text-ink/50">3D</span>
        </div>
        <span className="ml-auto flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-[11.5px] text-emerald-700 md:ml-0">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />0 issues
        </span>
        <span className="hidden rounded-full bg-ink px-3 py-1.5 text-[12px] text-paper sm:block">Export</span>
      </div>

      <div className="flex min-h-0 flex-1 flex-col-reverse md:flex-row">
        {/* Conversation */}
        <div className="flex h-[46%] min-h-0 flex-col border-t border-ink/8 md:h-auto md:w-[36%] md:border-t-0 md:border-r lg:w-[32%]">
          <div className="hide-scrollbar flex min-h-0 flex-1 flex-col-reverse overflow-y-auto px-4 py-4">
            <div className="flex flex-col gap-3">
              {messages.length === 0 && steps.length === 0 && (
                <p className="px-1 text-[12.5px] text-ink/40">Describe a change. Hearth takes care of the rest.</p>
              )}
              {messages.map((m, i) =>
                m.from === "you" ? (
                  <div key={i} className="ml-6 animate-[fadeUp_.5s_var(--ease-out-expo)] self-end rounded-2xl rounded-br-md bg-ink px-3.5 py-2.5 text-[13px] leading-snug text-paper">
                    {m.text}
                  </div>
                ) : (
                  <div key={i} className="flex animate-[fadeUp_.5s_var(--ease-out-expo)] gap-2">
                    <HearthLogo className="mt-0.5 h-5 w-auto shrink-0" />
                    <p className="text-[13px] leading-relaxed text-ink/80">{m.text}</p>
                  </div>
                ),
              )}
              {steps.length > 0 && (
                <div className="flex animate-[fadeUp_.4s_var(--ease-out-expo)] gap-2">
                  <HearthLogo className="mt-0.5 h-5 w-auto shrink-0" />
                  <ul className="space-y-1.5 text-[12.5px]">
                    {steps.map((s) => (
                      <li key={s.label} className={`flex items-center gap-2 ${s.done ? "text-ink/45" : "text-ink/80"}`}>
                        {s.done ? (
                          <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 text-emerald-600" fill="none" stroke="currentColor" strokeWidth="2">
                            <path d="M3.5 8.5l3 3 6-7" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                        ) : (
                          <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-ember/30 border-t-ember" />
                        )}
                        {s.label}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>
          <div className="p-3">
            <div className="flex items-end gap-2 rounded-2xl border border-ink/12 bg-white px-3 py-2.5 shadow-[0_6px_20px_-12px_rgba(17,23,26,0.25)]">
              <p className={`min-h-[2.6em] flex-1 text-[13px] leading-snug ${draft ? "text-ink" : "text-ink/40"}`}>
                {draft || "Ask Hearth to change the house…"}
                {draft && <span className="caret ml-px inline-block h-[1.05em] w-[1.5px] translate-y-[2px] bg-ink" />}
              </p>
              <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition-colors ${draft ? "bg-ink text-paper" : "bg-ink/8 text-ink/35"}`}>
                <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <path d="M8 13V3m0 0L4 7m4-4 4 4" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span>
            </div>
          </div>
        </div>

        {/* Plan */}
        <div className="relative min-h-0 flex-1 bg-[#FBFAF8]">
          <div className="drafting-grid absolute inset-0 opacity-60" />
          <PlanDrawing plan={plan} />
          <div className="absolute right-3 bottom-3 left-3 hidden items-center justify-between rounded-xl border border-ink/8 bg-white/90 px-3 py-2 text-[11.5px] text-ink/55 backdrop-blur sm:flex">
            <span>
              {plan.bedroom ? "3 bedrooms" : "2 bedrooms"} · {plan.bedroom ? "132" : "118"} m²
            </span>
            <span>Estimate {plan.bedroom ? "$198,900" : "$186,400"}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

/** A little floor plan, 30 units to the metre. */
function PlanDrawing({ plan }: { plan: Plan }) {
  const wall = "#11171A";
  return (
    <svg viewBox="30 30 540 330" className="absolute inset-0 h-full w-full p-4 sm:p-8" aria-hidden>
      {/* Room fills */}
      <rect x="60" y="60" width="200" height="140" fill="#FFC36B" fillOpacity=".12" />
      <rect x="260" y="60" width="160" height="140" fill="#DE8559" fillOpacity=".12" />
      <rect x="60" y="200" width="130" height="120" fill="#9FB09A" fillOpacity=".16" />
      <rect x="190" y="200" width="80" height="120" fill="#8DB2D6" fillOpacity=".18" />
      <rect x="270" y="200" width="150" height="120" fill="#9FB09A" fillOpacity=".16" />

      {/* Kitchen island */}
      <rect
        x="300"
        y="118"
        height="22"
        rx="2"
        fill="#fff"
        stroke={wall}
        strokeWidth="1.5"
        className="transition-[width] duration-1000 ease-[var(--ease-out-expo)]"
        style={{ width: plan.island ? 84 : 54 }}
      />

      {/* Walls */}
      <rect x="60" y="60" width="360" height="260" fill="none" stroke={wall} strokeWidth="6" />
      <path d="M60 200H150M180 200H260M260 60V120M260 150V200M190 200V320M270 200V320M270 200H310M340 200H420" stroke={wall} strokeWidth="3" fill="none" />
      {/* Windows */}
      <path d="M100 60h60M300 60h70M60 240v40M420 90v70M100 320h50M320 320h60" stroke="#FBFAF8" strokeWidth="4" />
      <path d="M100 60h60M300 60h70M60 240v40M420 90v70M100 320h50M320 320h60" stroke={wall} strokeWidth="1" />

      {/* New bedroom */}
      <g className={`transition-opacity duration-700 ${plan.bedroom ? "opacity-100" : "opacity-0"}`}>
        <rect x="420" y="200" width="105" height="120" fill="#3D6FE0" fillOpacity=".08" />
        <path
          d="M420 200H525V320H420"
          fill="none"
          stroke={wall}
          strokeWidth="6"
          pathLength={1}
          strokeDasharray="1"
          strokeDashoffset={plan.bedroom ? 0 : 1}
          className="transition-[stroke-dashoffset] duration-[1400ms] ease-[var(--ease-out-expo)]"
        />
        <path d="M525 235v45" stroke="#FBFAF8" strokeWidth="4" />
        <path d="M525 235v45" stroke={wall} strokeWidth="1" />
        <rect x="416" y="196" width="113" height="128" fill="none" stroke="#3D6FE0" strokeWidth="1.5" strokeDasharray="5 4" rx="3" />
        <g fontFamily="var(--font-geist-mono)" fontSize="9" fill="#3D6FE0">
          <path d="M420 336h105M420 332v8M525 332v8" stroke="#3D6FE0" strokeWidth="1" />
          <text x="472" y="350" textAnchor="middle">3.50 m</text>
          <path d="M540 200v120M536 200h8M536 320h8" stroke="#3D6FE0" strokeWidth="1" />
          <text x="548" y="263" transform="rotate(90 548 263)" textAnchor="middle">4.00 m</text>
        </g>
        <text x="472" y="258" textAnchor="middle" fontFamily="var(--font-geist-mono)" fontSize="10" letterSpacing="1.2" fill={wall}>
          BEDROOM 3
        </text>
        <text x="472" y="272" textAnchor="middle" fontFamily="var(--font-geist-mono)" fontSize="8.5" fill={wall} fillOpacity=".5">
          14.0 m²
        </text>
      </g>

      {/* Labels */}
      <g fontFamily="var(--font-geist-mono)" fontSize="10" letterSpacing="1.2" fill={wall} textAnchor="middle">
        <text x="160" y="128">LIVING</text>
        <text x="340" y="100">KITCHEN</text>
        <text x="125" y="262">BEDROOM 1</text>
        <text x="230" y="262">BATH</text>
        <text x="345" y="262">BEDROOM 2</text>
      </g>
    </svg>
  );
}
