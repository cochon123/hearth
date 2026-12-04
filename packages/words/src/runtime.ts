/**
 * The tables at run time: which language is spoken, which tables are loaded, and a message put in words.
 *
 * A domain (`shell`, `findings`, `ledger`...) registers its compiled table when its module is imported, so a screen loads the words it uses and no more. Messages are formatted by Lingui's runtime
 * (`@lingui/core`, about 2.5 KB): the tables are compiled at build time (`scripts/compile.ts`), so no message parser is ever loaded.
 */
import { setupI18n, type I18n, type Messages } from "@lingui/core";
import { pseudoMessage } from "./pseudo";
import type { CompiledMessage, Language } from "./types";

export const LANGUAGES: readonly Language[] = ["en", "qps"];

/** The locale whose number, date and plural rules a language uses. `en` is written as it always was (US formats, which `Intl` gives plain `en`); the pseudo-locale uses English's. */
const INTL_LOCALE: Record<Language, string> = { en: "en", qps: "en" };

export function intlLocale(language: Language): string {
  return INTL_LOCALE[language];
}

export function isLanguage(value: unknown): value is Language {
  return typeof value === "string" && (LANGUAGES as readonly string[]).includes(value);
}

let current: Language = "en";
const listeners = new Set<() => void>();

/** The language the studio speaks now. */
export function language(): Language {
  return current;
}

export function setLanguage(next: Language): void {
  if (next === current) return;
  current = next;
  for (const listener of listeners) listener();
}

/** Told whenever the language changes. Returns the way to stop. */
export function onLanguage(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

type Table = Readonly<Record<string, CompiledMessage>>;

const english = new Map<string, Table>();
/** The messages each language speaks, by `domain:code`: English's, or the pseudo-locale's made from them. */
const spoken = new Map<Language, Map<string, CompiledMessage>>();
const speakers = new Map<Language, I18n>();

function messagesOf(lang: Language): Map<string, CompiledMessage> {
  let messages = spoken.get(lang);
  if (!messages) {
    messages = new Map();
    spoken.set(lang, messages);
    for (const [domain, table] of english) load(lang, messages, domain, table);
  }
  return messages;
}

function load(lang: Language, messages: Map<string, CompiledMessage>, domain: string, table: Table): void {
  const compiled: Record<string, CompiledMessage> = {};
  for (const [code, message] of Object.entries(table)) {
    const said = lang === "qps" ? pseudoMessage(message) : message;
    messages.set(`${domain}:${code}`, said);
    if (typeof said !== "string") compiled[`${domain}:${code}`] = said;
  }
  speakers.get(lang)?.load(intlLocale(lang), compiled as unknown as Messages);
}

/** Lingui's formatter for a language, holding the messages that need formatting (plain text never reaches it). */
function speaker(lang: Language): I18n {
  let i18n = speakers.get(lang);
  if (!i18n) {
    const locale = intlLocale(lang);
    const compiled: Record<string, CompiledMessage> = {};
    for (const [id, message] of messagesOf(lang)) if (typeof message !== "string") compiled[id] = message;
    i18n = setupI18n({ locale, messages: { [locale]: compiled as unknown as Messages } });
    speakers.set(lang, i18n);
  }
  return i18n;
}

/** A domain's English table, loaded once; every language that is speaking gets it too. */
export function register(domain: string, table: Table): void {
  if (english.has(domain)) return;
  english.set(domain, table);
  for (const [lang, messages] of spoken) load(lang, messages, domain, table);
}

/** Whether a domain's table has a message for this code. */
export function hasMessage(domain: string, code: string): boolean {
  return Object.hasOwn(english.get(domain) ?? {}, code);
}

/** Values a message is given: strings and numbers (dates as numbers or `Date`s). Parameters that need the house (a `Measure`, a `Ref`) are written by the caller first. */
export type Values = Readonly<Record<string, string | number | Date>>;

/** Lingui decodes `\u0041` and `\x41` anywhere in what it writes; a backslash in a value is written as an escape of itself, so it comes out as it went in. */
function guarded(values: Values | undefined): Record<string, unknown> | undefined {
  if (!values) return undefined;
  const out: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(values)) out[name] = typeof value === "string" && value.includes("\\") ? value.replace(/\\/g, "\\u005c") : value;
  return out;
}

/** A message in words. A code with no message is an error: every code has its English, and the type of each domain's `t` says which codes there are. */
export function message(domain: string, code: string, values?: Values, lang: Language = current): string {
  if (!hasMessage(domain, code)) throw new Error(`No words for ${domain}:${code}.`);
  const id = `${domain}:${code}`;
  const said = messagesOf(lang).get(id)!;
  return typeof said === "string" ? said : speaker(lang)._(id, guarded(values));
}

/** A domain's words, typed by its compiled table: `t(code)` for a message that must exist, `get(code)` for one that may not. */
export function domain<T extends Table>(name: string, table: T) {
  register(name, table);
  type Code = keyof T & string;
  return {
    name,
    t: (code: Code, values?: Values, lang?: Language): string => message(name, code, values, lang),
    get: (code: string, values?: Values, lang?: Language): string | undefined => (hasMessage(name, code) ? message(name, code, values, lang) : undefined),
    has: (code: string): code is Code => hasMessage(name, code),
    codes: (): Code[] => Object.keys(table) as Code[],
  };
}

export type Domain = ReturnType<typeof domain>;
