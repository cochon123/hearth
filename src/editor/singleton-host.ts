import { useEffect, useState } from "react";

type HostEntry = { setHost: (value: boolean) => void };

const waiters = new Map<string, HostEntry[]>();

/** First mounted instance of `name` wins; the next sibling takes over on unmount. */
export function useSingletonHost(name: string): boolean {
  const [host, setHost] = useState(false);

  useEffect(() => {
    let list = waiters.get(name);
    if (!list) {
      list = [];
      waiters.set(name, list);
    }
    const entry: HostEntry = { setHost };
    list.push(entry);
    const frame = requestAnimationFrame(() => {
      if (list[0] === entry) setHost(true);
    });
    return () => {
      cancelAnimationFrame(frame);
      const current = waiters.get(name);
      if (!current) return;
      const index = current.indexOf(entry);
      if (index >= 0) current.splice(index, 1);
      setHost(false);
      const next = current[0];
      if (next) requestAnimationFrame(() => next.setHost(true));
      else waiters.delete(name);
    };
  }, [name]);

  return host;
}
