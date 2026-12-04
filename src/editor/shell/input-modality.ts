/**
 * Says on the page which input was used last: `data-hearth-input="pointer"` after a click or a tap, `"keyboard"` after a key. The house views take the keyboard when they are pressed (so the arrows then
 * turn or move them), and a browser draws its keyboard ring on such a view when the last thing typed was a key, even though the press was a click. The ring is for someone moving by keys alone,
 * so the views draw it only while the last input was a key (`[data-hearth-focus-quiet]` in globals.css).
 */
let tracking = false;

export function trackInputModality(): void {
  if (tracking || typeof document === "undefined") return;
  tracking = true;
  const root = document.documentElement;
  const set = (value: "pointer" | "keyboard") => {
    if (root.dataset.hearthInput !== value) root.dataset.hearthInput = value;
  };
  const listen = { capture: true, passive: true } as const;
  window.addEventListener("pointerdown", () => set("pointer"), listen);
  window.addEventListener(
    "keydown",
    (event) => {
      // A modifier alone or a shortcut chord is not moving through the page.
      if (event.key === "Shift" || event.key === "Control" || event.key === "Alt" || event.key === "Meta") return;
      set("keyboard");
    },
    listen,
  );
}
