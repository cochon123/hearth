/**
 * What the house says back to the AI after a change (`packages/language/src/feedback.ts`). The AI always reads English, built from the same tables a person reads: the requirement kinds, the rules'
 * sources, what the importer held back and what would fix a requirement come from the ledger's table; the words of the feedback's own layout are here. The layout itself (ids, the place, measured
 * against required, ` · ` between them) stays in the feedback's code, and a golden of it on the real houses (`src/words/words.golden.test.ts`) shows any change to what the AI reads.
 */
export default {
  /** A unit after a number, as the AI reads it (shorter than a person's: `AWG`, not `AWG wire`). A unit with no entry is written as its code. */
  unit: {
    mm: "mm",
    mm2: "mm²",
    m2: "m²",
    m3: "m³",
    percent: "%",
    ratio: "",
    count: "",
    "fixture-units": "fixture units",
    va: "VA",
    amp: "A",
    awg: "AWG",
    cfm: "cfm",
    watt: "W",
    degree: "°",
    "u-value": "W/m²K",
    "yes-no": "",
  },
  test: {
    "at-least": "at least",
    "at-most": "at most",
    within: "between",
    equals: "exactly",
    present: "present",
  },
  /** The parts of one problem's line. */
  line: {
    room: "room {room}",
    storey: "storey {storey}",
    pieces: "pieces {pieces}",
    measured: "measured {measured}, needs {required}",
    "measured-test": "measured {measured}, needs {test} {required}",
    "not-known": "not known yet: {missing}",
    says: "the checks say: {says}",
    "to-fix": "to fix: {fix}",
    rule: "rule: {rule}",
    unowned: "found by the usual checks, no requirement covers it",
    "was-met": "was met",
    "was-not-met": "was not met",
    was: "was {state}",
    "still-met-thumb": "still met, but now only on a rule of thumb",
    "still-met-source": "still met, but now on its source",
  },
  /** The difference from where the turn started. */
  difference: {
    header: "Against where this turn started: closed {closed}, opened {opened}{split}, got worse {worsened}{worse}, changed {changed}, no longer owed {noLongerOwed} ({dropped} dropped without proof). Open now: {openNow} ({openAtStart} at the start).",
    split: " ({byAdded} owed by what you added, {elsewhere} on pieces that were already there)",
    "worse-note": " (met at the start, not now)",
    "owed-by-added": "Owed by what you added — these come with the request; they are work still to do, not a sign something went wrong",
    "owed-elsewhere": "Newly owed on pieces that were already there — this change created them",
    opened: "Opened",
    worsened: "Were met when this turn started and are not now",
    changed: "Changed",
    closed: "Closed",
    removed: "No longer owed",
    "unowned-added": "New problems the usual checks found that no requirement covers",
    "unowned-removed": "Gone: problems no requirement covered",
    older: "{n} older problems are unchanged. Ask with house.problems() to list them.",
    /** Why a requirement is no longer owed, as the AI reads it. */
    why: {
      "owner-removed": "the piece that owed it was removed",
      "storey-removed": "its storey was removed",
      "no-longer-owed-by-type": "the piece changed into something that does not owe it",
      "no-longer-carrying": "the wall no longer carries weight",
      "duty-moved": "the duty moved to another requirement",
      "condition-ended": "the condition that made it apply ended",
      "left-out": "the drawing changed so that the house no longer holds it: it owes being kept instead",
      "now-kept": "it was held back from the house, and the house now holds it",
      "dropped-without-proof": "NOTHING EXPLAINS WHY IT WENT: it was not solved, it vanished",
    },
  },
} as const;
