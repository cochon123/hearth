/**
 * The little syntax the house is written in: numbers, quoted text, true / false / null, lists `[a, b]`,
 * records `{k: v}`, a point `(x, y)`, and a bare name, which is only a piece of text without quotes.
 *
 * Writing and reading are exact inverses on anything this module wrote: the same value gives the same text,
 * and the same text gives the same value. Nothing is shortened and nothing is rounded.
 */

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** A name a person can type without quotes. Anything else is quoted. */
export const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const KEYWORDS = new Set(["true", "false", "null"]);

export class TextError extends Error {
  constructor(
    message: string,
    readonly line: number | null = null,
    readonly column: number | null = null,
  ) {
    super(message);
  }
}

/** Is this key one that holds the id of another piece (`wallId`, `roomIds`)? Those are written as names. */
export function isReferenceKey(key: string): boolean {
  return /[a-z0-9](Id|Ids)$/.test(key) || key === "id" || key === "ids";
}

export interface RenderContext {
  /** True when this text is a name of something in the house, so it is written without quotes. */
  isName(text: string): boolean;
  /** How keys inside a record are ordered. */
  compareKeys(a: string, b: string): number;
}

function renderNumber(n: number): string {
  if (!Number.isFinite(n)) throw new TextError(`A number in the house is not a real number (${String(n)}).`);
  return Object.is(n, -0) ? "-0" : String(n);
}

function isPoint(value: { [key: string]: Json }): value is { x: number; y: number } {
  const keys = Object.keys(value);
  return keys.length === 2 && typeof value.x === "number" && typeof value.y === "number" && Number.isFinite(value.x) && Number.isFinite(value.y) && keys.includes("x") && keys.includes("y");
}

export function renderKey(key: string): string {
  return NAME.test(key) ? key : JSON.stringify(key);
}

/** Write one value. `reference` is true inside a field that holds ids, so that texts naming a piece lose their quotes. */
export function renderValue(value: Json, ctx: RenderContext, reference = false): string {
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return renderNumber(value);
  if (typeof value === "string") {
    return reference && NAME.test(value) && !KEYWORDS.has(value) && ctx.isName(value) ? value : JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map((item) => renderValue(item, ctx, reference)).join(", ")}]`;
  if (isPoint(value)) return `(${renderNumber(value.x)}, ${renderNumber(value.y)})`;
  const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort(ctx.compareKeys);
  if (keys.length === 0) return "{}";
  return `{${keys.map((key) => `${renderKey(key)}: ${renderValue(value[key]!, ctx, isReferenceKey(key))}`).join(", ")}}`;
}

/** Walks one line of text. Positions are columns in that line, counted from 1 for the person. */
export class LineReader {
  pos = 0;
  constructor(
    readonly text: string,
    readonly line: number,
  ) {}

  fail(message: string, at = this.pos): never {
    throw new TextError(`Line ${this.line}, column ${at + 1}: ${message}`, this.line, at + 1);
  }

  skipSpace(): void {
    while (this.pos < this.text.length && (this.text[this.pos] === " " || this.text[this.pos] === "\t")) this.pos += 1;
  }

  atEnd(): boolean {
    this.skipSpace();
    return this.pos >= this.text.length || this.text[this.pos] === "#";
  }

  peek(): string {
    return this.text[this.pos] ?? "";
  }

  expect(char: string): void {
    this.skipSpace();
    if (this.peek() !== char) this.fail(`expected "${char}"${this.pos >= this.text.length ? " but the line ended" : ` but found "${this.peek()}"`}`);
    this.pos += 1;
  }

  /** A bare word: letters, digits, underscore, dot and dash, e.g. a kind such as `plumbing.fixture`. */
  word(): string {
    this.skipSpace();
    const start = this.pos;
    while (this.pos < this.text.length && /[A-Za-z0-9_.-]/.test(this.text[this.pos]!)) this.pos += 1;
    if (this.pos === start) this.fail(this.pos >= this.text.length ? "the line ended too soon" : `unexpected "${this.peek()}"`);
    return this.text.slice(start, this.pos);
  }

  quoted(): string {
    const start = this.pos;
    this.pos += 1;
    while (this.pos < this.text.length) {
      const char = this.text[this.pos]!;
      if (char === "\\") this.pos += 2;
      else if (char === '"') {
        this.pos += 1;
        try {
          const parsed: unknown = JSON.parse(this.text.slice(start, this.pos));
          if (typeof parsed === "string") return parsed;
        } catch {
          // fall through to the failure below
        }
        this.fail("this quoted text is not written correctly", start);
      } else this.pos += 1;
    }
    return this.fail("this quoted text never closes", start);
  }

  private number(): number {
    const match = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(this.text.slice(this.pos));
    if (!match) this.fail(`expected a number but found "${this.peek()}"`);
    this.pos += match[0].length;
    return match[0] === "-0" ? -0 : Number(match[0]);
  }

  value(): Json {
    this.skipSpace();
    const char = this.peek();
    if (char === "") return this.fail("expected a value but the line ended");
    if (char === '"') return this.quoted();
    if (char === "-" || (char >= "0" && char <= "9")) return this.number();
    if (char === "[") {
      this.pos += 1;
      const items: Json[] = [];
      this.skipSpace();
      if (this.peek() === "]") {
        this.pos += 1;
        return items;
      }
      for (;;) {
        items.push(this.value());
        this.skipSpace();
        if (this.peek() === ",") {
          this.pos += 1;
          continue;
        }
        this.expect("]");
        return items;
      }
    }
    if (char === "{") {
      this.pos += 1;
      const record: { [key: string]: Json } = {};
      this.skipSpace();
      if (this.peek() === "}") {
        this.pos += 1;
        return record;
      }
      for (;;) {
        this.skipSpace();
        const at = this.pos;
        const key = this.peek() === '"' ? this.quoted() : this.word();
        this.expect(":");
        if (Object.prototype.hasOwnProperty.call(record, key)) this.fail(`"${key}" is written twice in this record`, at);
        Object.defineProperty(record, key, { value: this.value(), enumerable: true, writable: true, configurable: true });
        this.skipSpace();
        if (this.peek() === ",") {
          this.pos += 1;
          continue;
        }
        this.expect("}");
        return record;
      }
    }
    if (char === "(") {
      this.pos += 1;
      this.skipSpace();
      const x = this.number();
      this.expect(",");
      this.skipSpace();
      const y = this.number();
      this.expect(")");
      return { x, y };
    }
    const at = this.pos;
    const word = this.word();
    if (word === "true") return true;
    if (word === "false") return false;
    if (word === "null") return null;
    if (!NAME.test(word)) this.fail(`"${word}" is not a name; put it in quotes if it is text`, at);
    return word;
  }
}

/** `key=value` pairs until the end of the line or a comment. */
export function readFields(reader: LineReader): [string, Json][] {
  const fields: [string, Json][] = [];
  const seen = new Set<string>();
  while (!reader.atEnd()) {
    const at = reader.pos;
    const key = reader.peek() === '"' ? reader.quoted() : reader.word();
    if (reader.peek() !== "=") reader.fail(`expected "=" after ${key}`);
    reader.pos += 1;
    if (seen.has(key)) reader.fail(`"${key}" is written twice on this line`, at);
    seen.add(key);
    fields.push([key, reader.value()]);
    const next = reader.peek();
    if (next !== "" && next !== " " && next !== "\t" && next !== "#") reader.fail(`expected a space before "${next}"`);
  }
  return fields;
}
