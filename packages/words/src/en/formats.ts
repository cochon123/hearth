/**
 * The words the formats need: a moment said relative to now, and a date said in full. Numbers, months and clock times come from the language's own formats (`Intl`); only the words around them are
 * here.
 */
export default {
  when: {
    /** A moment yesterday: `time` is the clock time in the language's format. */
    yesterday: "yesterday at {time}",
    /** A moment before yesterday: the short date, then the clock time. */
    earlier: "{date} {time}",
    /** The long form, on hover: `2:46 PM, 16th September 2026`. `year` is given as written (no grouping). */
    full: "{time}, {day, selectordinal, one {#st} two {#nd} few {#rd} other {#th}} {month} {year}",
  },
  /** A measure in the house's units. `value` is the number already written in the language's format. */
  measure: {
    metre: "{value} m",
    "square-metre": "{value} m²",
    "cubic-metre": "{value} m³",
    millimetre: "{value} mm",
    "square-foot": "{value} ft²",
    "cubic-foot": "{value} ft³",
    /** Feet and inches: `11'-10"`. `sign` is the minus sign or nothing. */
    "feet-inches": "{sign}{feet}'-{inches}\"",
    /** Whole inches with a quarter fraction: `30"`, `1 1/2"`, `1/4"`. */
    inches: "{sign}{inches}\"",
  },
} as const;
