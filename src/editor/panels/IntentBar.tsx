"use client";

import { useMemo, useState } from "react";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command";
import { sharedCopyText } from "@/editor/house-copy";
import { canRedo, canUndo, useEditorStore } from "@/editor/store";
import { registeredIntents } from "@/editor/intent-catalog";
import { useActions, useTools } from "@/shell/LayoutProvider";
import type { ActionId } from "@/shell/actions";
import { useWords } from "@/words/use-words";
import { downloadText, slugName } from "@/export";
import { sendMenuLabel } from "@/core/bim/presentation";
import { deliverPrintSheet } from "@/editor/print-sheet";
import { runStudioExport } from "@/editor/studio-export";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { systemsSorted } from "@/systems/registry";
import type { IntentDefinition } from "@/systems/contract";

export function IntentBar({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const model = useEditorStore((s) => (open ? s.model : null));
  const history = useEditorStore((s) => (open ? s.history : null));
  const getApi = useEditorStore((s) => s.getApi);
  const undo = useEditorStore((s) => s.undo);
  const redo = useEditorStore((s) => s.redo);
  const setSystem = useEditorStore((s) => s.setSystem);
  const setLevel = useEditorStore((s) => s.setLevel);
  const actions = useActions();
  const tools = useTools();
  const w = useWords();
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  const intents = useMemo(() => {
    if (!model || !history) return [];
    const exportFailed = (error: unknown) => setNotice(error instanceof Error ? error.message : w.t("shell:commandBar.checkFailed"));
    const deliverFailed = (error: unknown) => setNotice(error instanceof Error ? error.message : w.t("shell:commandBar.deliverFailed"));
    const saveCopy = ({ close }: { close: () => void }) => {
      const house = useEditorStore.getState().model;
      downloadText(`${slugName(house.name)}.hearth.json`, sharedCopyText(house), "application/json");
      close();
    };
    const openCopy = ({ close }: { close: () => void }) => {
      document.getElementById("hearth-import-json")?.click();
      close();
    };
    // Each command is offered where its action is: saving and opening a copy have plain words in one layout and the file's in another.
    const builtins: Array<IntentDefinition & { action: ActionId }> = [
      {
        action: "command.undo",
        id: "core.undo",
        label: w.t("shell:commandBar.undo"),
        keywords: ["undo", "back"],
        shortcut: "⌘Z",
        group: "Edit",
        run: ({ close }) => {
          undo();
          close();
        },
      },
      {
        action: "command.redo",
        id: "core.redo",
        label: w.t("shell:commandBar.redo"),
        keywords: ["redo"],
        shortcut: "⇧⌘Z",
        group: "Edit",
        run: ({ close }) => {
          redo();
          close();
        },
      },
      {
        action: "command.fit",
        id: "core.view.fit",
        label: w.t("shell:commandBar.fit"),
        keywords: ["fit", "zoom", "frame", "reset view", "home", "viewport"],
        shortcut: "0",
        group: "View",
        run: ({ close }) => {
          useEditorStore.getState().requestFit();
          close();
        },
      },
      {
        action: "command.export-json",
        id: "core.export.json",
        label: w.t("shell:commandBar.exportJson"),
        keywords: ["export", "save", "json", "file", "download"],
        group: "File",
        run: saveCopy,
      },
      {
        action: "command.save-copy",
        id: "core.export.json",
        label: w.t("shell:commandBar.saveCopy"),
        keywords: ["export", "save", "json", "file", "download"],
        group: w.t("shell:commandBar.house"),
        run: saveCopy,
      },
      {
        action: "command.export-svg",
        id: "core.export.svg",
        label: w.t("shell:commandBar.exportSvg"),
        keywords: ["export", "svg", "plan", "file", "download"],
        group: "File",
        run: ({ close }) => {
          close();
          void runStudioExport("svg").catch(exportFailed);
        },
      },
      {
        action: "command.export-dxf",
        id: "core.export.dxf",
        label: w.t("shell:commandBar.exportDxf"),
        keywords: ["export", "dxf", "cad", "file", "download"],
        group: "File",
        run: ({ close }) => {
          close();
          void runStudioExport("dxf").catch(exportFailed);
        },
      },
      {
        action: "command.send-freecad",
        id: "core.send.freecad",
        label: sendMenuLabel("freecad"),
        keywords: ["freecad", "ifc", "bim", "send", "open", "export"],
        group: "Send out",
        run: ({ close }) => {
          void runStudioExport("freecad").catch(deliverFailed);
          close();
        },
      },
      {
        action: "command.send-revit",
        id: "core.send.revit",
        label: sendMenuLabel("revit"),
        keywords: ["revit", "ifc", "bim", "send", "open", "export"],
        group: "Send out",
        run: ({ close }) => {
          void runStudioExport("revit").catch(deliverFailed);
          close();
        },
      },
      {
        action: "command.import-json",
        id: "core.file.import",
        label: w.t("shell:commandBar.importJson"),
        keywords: ["import", "open", "json", "file"],
        group: "File",
        run: openCopy,
      },
      {
        action: "command.open-copy",
        id: "core.file.import",
        label: w.t("shell:commandBar.openCopy"),
        keywords: ["import", "open", "json", "file"],
        group: w.t("shell:commandBar.house"),
        run: openCopy,
      },
      {
        action: "command.print",
        id: "core.file.print",
        label: w.t("shell:commandBar.print"),
        keywords: ["print", "pdf", "sheet"],
        group: actions.has("tool.keys") ? "File" : w.t("shell:commandBar.house"),
        run: ({ close }) => {
          const s = useEditorStore.getState();
          void deliverPrintSheet(s.model, {
            priceOverrides: s.priceOverrides,
            contingencyPct: s.contingencyPct,
          }).catch(deliverFailed);
          close();
        },
      },
    ];
    const systems = actions.has("command.switch-layer")
      ? systemsSorted().map((s) => ({
          id: `core.system.${s.id}`,
          label: w.t("shell:commandBar.switchTo", { layer: s.label }),
          keywords: [s.id, s.label, "system", "layer"],
          group: "Systems",
          run: ({ close }: { close: () => void }) => {
            setSystem(s.id);
            close();
          },
        }))
      : [];
    const levels = actions.has("command.go-to-floor")
      ? model.levels.map((l) => ({
          id: `core.level.${l.id}`,
          label: w.t("shell:commandBar.goTo", { floor: l.name }),
          keywords: ["level", "floor", l.name],
          group: "Levels",
          run: ({ close }: { close: () => void }) => {
            setLevel(l.id);
            close();
          },
        }))
      : [];
    const offered = builtins.filter((intent) => actions.has(intent.action)).map(({ action, ...intent }) => (void action, intent));
    return [...offered, ...systems, ...levels, ...(actions.has("command.system-intents") ? registeredIntents() : [])];
  }, [actions, history, model, redo, setLevel, setSystem, undo, w]);

  const close = () => onOpenChange(false);

  return (
    <>
    <CommandDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setQuery("");
        onOpenChange(next);
      }}
      title={w.t("shell:commandBar.title")}
      description={w.t("shell:commandBar.description")}
    >
      <CommandInput
        placeholder={actions.has("tool.keys") ? w.t("shell:commandBar.placeholder") : w.t("shell:commandBar.ask")}
        value={query}
        onValueChange={setQuery}
      />
      <CommandList>
        <CommandEmpty>{w.t("shell:commandBar.empty")}</CommandEmpty>
        {group(intents).map(([name, items]) => (
          <CommandGroup key={name} heading={name}>
            {items.map((intent) => (
              <CommandItem
                key={intent.id}
                value={`${intent.label} ${intent.keywords?.join(" ") ?? ""} ${intent.id}`}
                disabled={
                  intent.id === "core.undo"
                    ? !(history && canUndo(history))
                    : intent.id === "core.redo"
                      ? !(history && canRedo(history))
                      : false
                }
                onSelect={() => intent.run({ api: getApi(tools), close })}
              >
                {intent.label}
                {intent.shortcut ? <CommandShortcut>{intent.shortcut}</CommandShortcut> : null}
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
      </CommandList>
    </CommandDialog>
    <Dialog open={notice !== null} onOpenChange={() => setNotice(null)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{w.t("shell:commandBar.exportFailed")}</DialogTitle>
          <DialogDescription>{notice}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button onClick={() => setNotice(null)}>{w.t("shell:dialog.close")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    </>
  );
}

function group(intents: IntentDefinition[]) {
  const map = new Map<string, IntentDefinition[]>();
  for (const intent of intents) {
    const key = intent.group ?? "Commands";
    const list = map.get(key) ?? [];
    list.push(intent);
    map.set(key, list);
  }
  return [...map.entries()];
}
