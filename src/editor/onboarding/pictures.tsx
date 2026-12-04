/**
 * Small line pictures for the first-run choices: what each way of working, and
 * each way of starting, puts in front of you. Drawn in the current text colour
 * so they follow the theme; purely decorative (the card's words carry the meaning).
 */

const frame = "absolute inset-0 size-full";

/** Simple: one quiet column, a request, an answer, and the place to ask. */
export function SimplePicture() {
  return (
    <svg viewBox="0 0 160 90" className={frame} fill="none" preserveAspectRatio="xMidYMid meet">
      <rect x="86" y="13" width="46" height="12" rx="6" fill="currentColor" opacity="0.16" />
      <rect x="28" y="33" width="78" height="4" rx="2" fill="currentColor" opacity="0.28" />
      <rect x="28" y="41" width="92" height="4" rx="2" fill="currentColor" opacity="0.2" />
      <rect x="28" y="49" width="60" height="4" rx="2" fill="currentColor" opacity="0.2" />
      <rect x="24" y="63" width="112" height="15" rx="7.5" fill="var(--card)" stroke="currentColor" strokeOpacity="0.22" />
      <rect x="32" y="69" width="40" height="3" rx="1.5" fill="currentColor" opacity="0.18" />
      <circle cx="127.5" cy="70.5" r="4.5" fill="currentColor" opacity="0.75" />
    </svg>
  );
}

/** Architect: the conversation, the plan and the 3D view side by side. */
export function ArchitectPicture() {
  return (
    <svg viewBox="0 0 160 90" className={frame} fill="none" preserveAspectRatio="xMidYMid meet">
      {/* conversation column */}
      <rect x="10" y="12" width="34" height="66" rx="4" fill="var(--card)" stroke="currentColor" strokeOpacity="0.14" />
      <rect x="15" y="19" width="22" height="3" rx="1.5" fill="currentColor" opacity="0.22" />
      <rect x="15" y="26" width="16" height="3" rx="1.5" fill="currentColor" opacity="0.16" />
      <rect x="22" y="35" width="17" height="6" rx="3" fill="currentColor" opacity="0.14" />
      <rect x="14" y="69" width="26" height="5" rx="2.5" stroke="currentColor" strokeOpacity="0.2" />
      {/* plan */}
      <rect x="48" y="12" width="50" height="66" rx="4" fill="var(--card)" stroke="currentColor" strokeOpacity="0.14" />
      <g stroke="currentColor" strokeOpacity="0.7" strokeWidth="1.4" strokeLinecap="square">
        <path d="M55 22h36v46H55z" />
        <path d="M55 46h14M76 46h15" />
        <path d="M76 22v13M76 41v5" />
        <path d="M80 46v22" />
      </g>
      <path d="M69 46a7 7 0 0 1 7-7" stroke="currentColor" strokeOpacity="0.35" />
      {/* 3D */}
      <rect x="102" y="12" width="48" height="66" rx="4" fill="var(--card)" stroke="currentColor" strokeOpacity="0.14" />
      <g stroke="currentColor" strokeOpacity="0.6" strokeLinejoin="round">
        {/* back slope, front wall with its gable, side wall, front slope */}
        <path d="M108 52l8-7 18-9-8 7z" fill="currentColor" fillOpacity="0.1" />
        <path d="M108 64l16 8V60l-8-15-8 7z" fill="currentColor" fillOpacity="0.06" />
        <path d="M124 72l18-9V51l-18 9z" fill="currentColor" fillOpacity="0.16" />
        <path d="M124 60l18-9-8-15-18 9z" fill="currentColor" fillOpacity="0.26" />
        <path d="M118 69v-6l3 1.5v6z" fill="currentColor" fillOpacity="0.3" stroke="none" />
      </g>
    </svg>
  );
}

/** From scratch: an empty lot waiting for a house. */
export function ScratchPicture() {
  return (
    <svg viewBox="0 0 160 90" className={frame} fill="none" preserveAspectRatio="xMidYMid meet">
      <rect
        x="40"
        y="14"
        width="80"
        height="62"
        rx="3"
        stroke="currentColor"
        strokeOpacity="0.45"
        strokeDasharray="4 3.5"
      />
      <g stroke="currentColor" strokeOpacity="0.55" strokeLinecap="round">
        <path d="M80 39v12M74 45h12" />
      </g>
      <circle cx="133" cy="27" r="6" fill="currentColor" opacity="0.14" />
      <circle cx="139" cy="35" r="4" fill="currentColor" opacity="0.1" />
      <circle cx="27" cy="64" r="4.5" fill="currentColor" opacity="0.12" />
      <path d="M28 76h104" stroke="currentColor" strokeOpacity="0.12" />
    </svg>
  );
}

/** Sample house: a plan already drawn, rooms, doors and a stair. */
export function SamplePicture() {
  return (
    <svg viewBox="0 0 160 90" className={frame} fill="none" preserveAspectRatio="xMidYMid meet">
      <rect x="38" y="14" width="84" height="62" rx="1" fill="var(--card)" />
      <g stroke="currentColor" strokeOpacity="0.75" strokeWidth="1.6" strokeLinecap="square">
        <path d="M38 14h84v62H38z" />
        <path d="M78 14v22M78 43v7" />
        <path d="M38 50h18M64 50h58" />
        <path d="M100 50v26" />
      </g>
      <g stroke="currentColor" strokeOpacity="0.35">
        <path d="M78 43a7 7 0 0 1-7-7" />
        <path d="M56 50a8 8 0 0 0 8-8" />
      </g>
      <g stroke="currentColor" strokeOpacity="0.3">
        <path d="M104 55h14M104 59h14M104 63h14M104 67h14M104 71h14" />
      </g>
      <rect x="86" y="22" width="26" height="14" rx="2" fill="currentColor" opacity="0.08" />
      <rect x="46" y="58" width="20" height="10" rx="2" fill="currentColor" opacity="0.08" />
    </svg>
  );
}
