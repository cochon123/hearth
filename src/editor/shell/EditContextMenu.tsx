"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Clipboard, Copy, Scissors, TextSelect } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useEditorStore } from "@/editor/store";

type OpenMenu = { x: number; y: number; target: HTMLElement };

function isEditable(target: HTMLElement): boolean {
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
    return !target.disabled && !target.readOnly;
  }
  return target.isContentEditable;
}

function hasSelection(target: HTMLElement): boolean {
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
    try {
      return target.selectionStart !== target.selectionEnd;
    } catch {
      return false;
    }
  }
  return Boolean(window.getSelection()?.toString());
}

function insertText(target: HTMLElement, value: string) {
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
    try {
      const start = target.selectionStart ?? target.value.length;
      const end = target.selectionEnd ?? start;
      target.setRangeText(value, start, end, "end");
    } catch {
      target.value += value;
    }
    target.dispatchEvent(new Event("input", { bubbles: true }));
    return;
  }
  if (target.isContentEditable) {
    document.execCommand("insertText", false, value);
  }
}

export function EditContextMenu() {
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onContextMenu = (event: MouseEvent) => {
      if (event.defaultPrevented) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest("[role='menu'], [data-context-menu-owned]")) return;
      // Element actions have their own menu, opened by the plan and 3D views.
      if (useEditorStore.getState().contextMenu) return;
      let htmlTarget: Element | null = target;
      while (htmlTarget && !(htmlTarget instanceof HTMLElement)) htmlTarget = htmlTarget.parentElement;
      if (!(htmlTarget instanceof HTMLElement)) return;
      event.preventDefault();
      setMenu({ x: event.clientX, y: event.clientY, target: htmlTarget });
    };
    const close = (event: Event) => {
      if (menuRef.current?.contains(event.target as Node)) return;
      setMenu(null);
    };
    const onBlur = () => setMenu(null);
    document.addEventListener("contextmenu", onContextMenu);
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("contextmenu", onContextMenu);
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  useEffect(() => {
    if (!menu) return;
    const dismiss = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenu(null);
    };
    document.addEventListener("pointerdown", dismiss, true);
    return () => document.removeEventListener("pointerdown", dismiss, true);
  }, [menu]);

  if (!menu || typeof document === "undefined") return null;
  const editable = isEditable(menu.target);
  const selected = hasSelection(menu.target);
  const width = 176;
  const left = Math.min(menu.x, window.innerWidth - width - 8);
  const top = Math.min(menu.y, window.innerHeight - 164);

  const run = (action: () => void) => {
    action();
    setMenu(null);
  };

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label="Text actions"
      className="fixed z-[100] min-w-44 rounded-lg border border-border/80 bg-popover p-1 text-popover-foreground shadow-lg ring-1 ring-foreground/10"
      style={{ left: Math.max(8, left), top: Math.max(8, top) }}
      onContextMenu={(event) => event.preventDefault()}
    >
      <EditMenuItem icon={<Scissors />} label="Cut" disabled={!selected || !editable} onSelect={() => run(() => {
        menu.target.focus();
        document.execCommand("cut");
      })} />
      <EditMenuItem icon={<Copy />} label="Copy" disabled={!selected} onSelect={() => run(() => {
        menu.target.focus();
        document.execCommand("copy");
      })} />
      <EditMenuItem icon={<Clipboard />} label="Paste" disabled={!editable} onSelect={() => {
        menu.target.focus();
        void navigator.clipboard?.readText().then((value) => insertText(menu.target, value)).catch(() => undefined);
        setMenu(null);
      }} />
      <div className="my-1 h-px bg-border" role="separator" />
      <EditMenuItem icon={<TextSelect />} label="Select all" onSelect={() => run(() => {
        if (editable) {
          menu.target.focus();
          if (menu.target instanceof HTMLInputElement || menu.target instanceof HTMLTextAreaElement) menu.target.select();
          else document.execCommand("selectAll");
        } else {
          document.execCommand("selectAll");
        }
      })} />
    </div>,
    document.body,
  );
}

function EditMenuItem({
  icon,
  label,
  disabled,
  onSelect,
}: {
  icon: React.ReactNode;
  label: string;
  disabled?: boolean;
  onSelect: () => void;
}) {
  return (
    <Button
      type="button"
      role="menuitem"
      variant="ghost"
      size="sm"
      disabled={disabled}
      className="w-full justify-start font-normal text-foreground [&>svg]:text-muted-foreground"
      onMouseDown={(event) => event.preventDefault()}
      onClick={onSelect}
    >
      {icon}
      {label}
    </Button>
  );
}
