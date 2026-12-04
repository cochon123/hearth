import { useMemo, useSyncExternalStore } from "react";
import { formatMeasure, formatMoney, formatNumber, formatWhen, language, onLanguage, say, type Code, type Language, type Measure, type MeasureOptions, type Money, type Param, type Said, type SayContext, type When } from "@hearth/words";

/** The words of the language spoken now, for a component: it renders again when the language changes. */
export interface Words {
  lang: Language;
  /** A code of a loaded table, in words. */
  t(code: Code, params?: Readonly<Record<string, Param>>, context?: Omit<SayContext, "lang">): string;
  /** Something Hearth says, in words. */
  say(said: Said, context?: Omit<SayContext, "lang">): string;
  number(n: number): string;
  measure(m: Measure, options?: Omit<MeasureOptions, "lang">): string;
  money(m: Money, options?: { whole?: boolean }): string;
  when(w: When, options?: { now?: number }): string;
}

export function useWords(): Words {
  const lang = useSyncExternalStore(onLanguage, language, language);
  return useMemo<Words>(
    () => ({
      lang,
      t: (code, params, context) => say({ code, params }, { ...context, lang }),
      say: (said, context) => say(said, { ...context, lang }),
      number: (n) => formatNumber(n, { lang }),
      measure: (m, options) => formatMeasure(m, { ...options, lang }),
      money: (m, options) => formatMoney(m, { ...options, lang }),
      when: (w, options) => formatWhen(w, { ...options, lang }),
    }),
    [lang],
  );
}
