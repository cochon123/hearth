"use client";

import { Copy, EyeOff, Layers, MessageSquare, ScanSearch, Trash2 } from "lucide-react";
import { useEditorStore } from "@/editor/store";
import { dispatchShellEvent, FOCUS_COMPOSER_EVENT } from "@/editor/shell/events";
import { elementLabel, kindLabel } from "@/core/model/element-labels";
import { owningSystemId } from "@/editor/inspectors/registry";
import { getSystem } from "@/systems/registry";
import { systemAccent, systemAccentFill } from "@/systems/accents";
import { usePrefersReducedMotion } from "@/editor/experience/motion";
import {
  contextMenuCapabilities,
  deleteCommands,
  duplicateCommands,
} from "@/editor/context-menu/actions";
import { useSingletonHost } from "@/editor/singleton-host";
import { Menu, MenuItem } from "@/components/ui/menu";
import { useActions, useArrangement } from "@/shell/LayoutProvider";
import { useWords } from "@/words/use-words";

function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n));
}

export function ElementContextMenu() {
  const host = useSingletonHost("element-context-menu");
  const menu = useEditorStore((s) => s.contextMenu);
  const close = useEditorStore((s) => s.closeContextMenu);
  const model = useEditorStore((s) => (s.contextMenu ? s.model : null));
  const select = useEditorStore((s) => s.select);
  const openInspector = useEditorStore((s) => s.openInspector);
  const hideElements = useEditorStore((s) => s.hideElements);
  const dispatchBatch = useEditorStore((s) => s.dispatchBatch);
  const activeSystemId = useEditorStore((s) => s.activeSystemId);
  const reducedMotion = usePrefersReducedMotion();
  const actions = useActions();
  // A part's layer is named only where the layers are shown to be switched.
  const { layerStrip } = useArrangement();
  const w = useWords();

  if (!host || !menu || !model || typeof document === "undefined") return null;

  const caps = contextMenuCapabilities(model, menu.ids);
  const primary = model.elements[menu.ids[0] ?? ""];
  const multi = menu.ids.length > 1;
  const title = multi ? w.t("shell:partMenu.elements", { count: menu.ids.length }) : elementLabel(primary);
  const ownerId = owningSystemId(primary, activeSystemId);
  const ownerSystem = getSystem(ownerId);
  const subtitle = multi
    ? w.t("shell:partMenu.multiple")
    : [primary ? kindLabel(primary.kind) : null, layerStrip ? ownerSystem?.label : null].filter(Boolean).join(" · ");
  const HeaderIcon = multi ? Layers : (ownerSystem?.icon ?? Layers);
  const headerAccent = systemAccent(ownerId);
  const width = 220;
  const left = clamp(menu.x, 8, window.innerWidth - width - 8);
  const top = clamp(menu.y, 8, window.innerHeight - 280);

  const run = (fn: () => void) => {
    fn();
    close();
  };

  return (
    <Menu
      key={`${menu.ids.join(",")}:${menu.x}:${menu.y}`}
      label={w.t("shell:partMenu.label", { title })}
      x={left}
      y={top}
      reducedMotion={reducedMotion}
      onClose={close}
    >
      <div className="flex items-center gap-2 px-2 pt-1.5 pb-2">
        <span
          aria-hidden
          className="flex size-7 shrink-0 items-center justify-center rounded-md"
          style={{ backgroundColor: systemAccentFill(ownerId, 0.2), color: headerAccent }}
        >
          <HeaderIcon className="size-3.5" />
        </span>
        <span className="grid min-w-0">
          <span className="truncate font-heading text-sm leading-tight font-semibold text-foreground">
            {title}
          </span>
          {subtitle ? (
            <span className="truncate text-micro leading-tight text-muted-foreground">{subtitle}</span>
          ) : null}
        </span>
      </div>
      {actions.has("menu.inspect") ? (
        <MenuItem
          icon={<ScanSearch className="size-3.5" />}
          label={menu.ids.length > 1 ? w.t("shell:partMenu.select") : w.t("shell:partMenu.inspect")}
          onSelect={() =>
            run(() => {
              select(menu.ids);
              if (menu.ids.length === 1) openInspector();
            })
          }
        />
      ) : null}
      {actions.has("menu.ask") ? (
        <MenuItem
          icon={<MessageSquare className="size-3.5" />}
          label={w.t("shell:partMenu.ask")}
          onSelect={() =>
            run(() => {
              select(menu.ids);
              dispatchShellEvent(FOCUS_COMPOSER_EVENT);
            })
          }
        />
      ) : null}
      {actions.has("menu.hide") ? (
        <MenuItem
          icon={<EyeOff className="size-3.5" />}
          label={menu.ids.length > 1 ? w.t("shell:partMenu.hideSelected") : w.t("shell:partMenu.hide")}
          disabled={!caps.hide}
          onSelect={() =>
            run(() => {
              hideElements(menu.ids);
            })
          }
        />
      ) : null}
      {caps.duplicate && actions.has("menu.duplicate") ? (
        <MenuItem
          icon={<Copy className="size-3.5" />}
          label={w.t("shell:partMenu.duplicate")}
          onSelect={() =>
            run(() => {
              const commands = duplicateCommands(model, menu.ids[0]!);
              if (commands.length === 0) return;
              dispatchBatch(commands, w.t("shell:partMenu.duplicate"));
              const added = commands
                .map((c) =>
                  c.type === "element.add" ? c.payload.element.id : undefined,
                )
                .filter((id): id is string => Boolean(id));
              if (added[0]) select([added[0]]);
            })
          }
        />
      ) : null}
      {caps.remove && actions.has("menu.delete") ? (
        <>
          <div className="my-1 h-px bg-border" role="separator" />
          <MenuItem
            icon={<Trash2 className="size-3.5" />}
            label={menu.ids.length > 1 ? w.t("shell:partMenu.deleteSelected") : w.t("shell:partMenu.delete")}
            destructive
            onSelect={() =>
              run(() => {
                dispatchBatch(deleteCommands(menu.ids), w.t("shell:partMenu.delete"));
                select([]);
              })
            }
          />
        </>
      ) : null}
    </Menu>
  );
}
