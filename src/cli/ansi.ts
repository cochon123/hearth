const enabled =
  process.env.NO_COLOR !== "1" &&
  process.env.NO_COLOR !== "true" &&
  Boolean(process.stdout.isTTY);

function wrap(code: string, text: string): string {
  if (!enabled) return text;
  return `${code}${text}\x1b[0m`;
}

export const ansi = {
  enabled,
  gold: (t: string) => wrap("\x1b[38;2;224;170;104m", t),
  dim: (t: string) => wrap("\x1b[2m", t),
  bold: (t: string) => wrap("\x1b[1m", t),
  red: (t: string) => wrap("\x1b[31m", t),
  green: (t: string) => wrap("\x1b[32m", t),
  yellow: (t: string) => wrap("\x1b[33m", t),
  cyan: (t: string) => wrap("\x1b[36m", t),
};
