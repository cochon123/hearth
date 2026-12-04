"use client";

import {
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import {
  Copy,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  SquarePen,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { SettingsButton } from "@/editor/panels/SettingsButton";
import { useControlLabels } from "@/components/ui/control-labels";
import { cn } from "@/lib/cn";
import { useWords } from "@/words/use-words";
import { formatWhenFull } from "@hearth/words";
import { BROWSER_FORMAT_LOCALE } from "@/words/studio-formats";
import { DeleteHouseDialog, RenameHouseDialog } from "./HouseDialogs";
import "./ThreadSidebar.css";
import {
  emptyConversationCopy,
  compactAge,
  groupConversationsByHouse,
  searchSidebarConversations,
  searchSidebarHouses,
} from "./ThreadSidebar.logic";
import {
  sameShellThread,
  type ShellThread,
  type ShellThreadStatus,
  type ThreadSidebarHandlers,
} from "./types";

function statusLabel(status: ShellThreadStatus): string {
  if (status === "running") return "Working";
  if (status === "attention") return "Needs you";
  if (status === "error") return "Something went wrong";
  return "Idle";
}

/**
 * Where a conversation needs a look, in the margin left of its title, so every title starts at the same place
 * whether it has a dot or not.
 */
function StatusDot({ status }: { status: ShellThreadStatus }) {
  if (status === "idle") return null;
  return (
    <span
      title={statusLabel(status)}
      aria-label={statusLabel(status)}
      className={cn(
        "absolute start-2 top-1/2 size-1.5 -translate-y-1/2 rounded-full",
        status === "running" && "bg-success",
        status === "attention" && "bg-amber-500 dark:bg-amber-300/90",
        status === "error" && "bg-destructive",
      )}
    />
  );
}


function HeaderIconButton({
  label,
  onClick,
  children,
  pressed,
  testId,
}: {
  label: string;
  onClick?: () => void;
  children: ReactNode;
  pressed?: boolean;
  testId?: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          className={cn(
            "relative size-7 shrink-0 text-muted-foreground hover:text-sidebar-foreground",
            pressed && "bg-sidebar-accent text-sidebar-foreground",
          )}
          onClick={onClick}
          aria-label={label}
          aria-pressed={pressed}
          data-hearth-new-house={testId === "new-house" ? true : undefined}
          data-hearth-new={testId === "new-thread" ? true : undefined}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top">{label}</TooltipContent>
    </Tooltip>
  );
}

export function ThreadSidebar({
  threads,
  activeThreadId,
  houses,
  activeProjectId,
  onNewHouse,
  onNewThreadIn,
  onRenameHouse,
  onDuplicateHouse,
  onDeleteHouse,
  onNewThread,
  onSelect,
  onRename,
  onDelete,
}: ThreadSidebarHandlers) {
  const w = useWords();
  const wordsAlways = useControlLabels() === "always";
  const [query, setQuery] = useState("");
  const [cursorKey, setCursorKey] = useState<string | null>(null);
  const [listFocused, setListFocused] = useState(false);
  const [renaming, setRenaming] = useState<{
    id: string;
    projectId: string;
  } | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renamingHouse, setRenamingHouse] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [deletingHouse, setDeletingHouse] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const found = useMemo(
    () => searchSidebarConversations(threads, query),
    [query, threads],
  );
  const foundHouses = useMemo(
    () => searchSidebarHouses(houses, query),
    [houses, query],
  );
  // Each house's conversations sit together under its name, and a house with none yet is still listed so it can be
  // opened. The keyboard walks the conversations in that order.
  const groups = useMemo(
    () => groupConversationsByHouse(found, foundHouses),
    [found, foundHouses],
  );
  const filtered = useMemo(
    () => groups.flatMap((group) => group.threads),
    [groups],
  );
  const searching = query.trim().length > 0;
  const emptyCopy = emptyConversationCopy({
    searching,
    visibleCount: groups.length,
    totalCount: threads.length + houses.length,
  });
  const activeIndex = filtered.findIndex(
    (thread) =>
      thread.id === activeThreadId && thread.projectId === activeProjectId,
  );
  const cursor = filtered.findIndex(
    (thread) => `${thread.projectId}:${thread.id}` === cursorKey,
  );
  const navigableIndex = cursor >= 0 ? cursor : activeIndex;

  const startRename = (thread: ShellThread) => {
    setRenaming({ id: thread.id, projectId: thread.projectId });
    setRenameValue(thread.title);
  };

  const commitRename = () => {
    if (!renaming) return;
    const title = renameValue.trim();
    if (title) onRename(renaming.id, title, renaming.projectId);
    setRenaming(null);
  };

  const moveCursor = (delta: number) => {
    if (filtered.length === 0) return;
    const from = navigableIndex < 0 ? (delta > 0 ? -1 : 0) : navigableIndex;
    const next = filtered[(from + delta + filtered.length) % filtered.length];
    if (next) setCursorKey(`${next.projectId}:${next.id}`);
  };

  const activateCursor = () => {
    const item = navigableIndex >= 0 ? filtered[navigableIndex] : filtered[0];
    if (item) onSelect(item.id, item.projectId);
  };

  const onSearchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape" && searching) {
      event.preventDefault();
      event.stopPropagation();
      setQuery("");
      return;
    }
    if (filtered.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      moveCursor(1);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      moveCursor(-1);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      activateCursor();
    }
  };

  const renderRow = (thread: ShellThread) => {
    const active =
      activeThreadId != null &&
      sameShellThread(thread, {
        id: activeThreadId,
        projectId: activeProjectId,
      });
    const highlighted =
      listFocused &&
      navigableIndex >= 0 &&
      filtered[navigableIndex] != null &&
      sameShellThread(filtered[navigableIndex]!, thread);
    const isRenaming = renaming != null && sameShellThread(thread, renaming);
    return (
      <SidebarRow
        key={`${thread.projectId}:${thread.id}`}
        thread={thread}
        active={active}
        highlighted={highlighted}
        isRenaming={isRenaming}
        renameValue={renameValue}
        onRenameValueChange={setRenameValue}
        onCommitRename={commitRename}
        onCancelRename={() => setRenaming(null)}
        onSelect={onSelect}
        onStartRename={startRename}
        onDelete={onDelete}
      />
    );
  };

  return (
    <aside
      className="relative flex h-full min-h-0 w-full flex-col bg-sidebar text-sidebar-foreground"
      data-hearth-sidebar
    >
      <div aria-hidden="true" className="hearth-grain" />
      <div className={cn("flex items-center gap-1 px-2 pt-2 pb-1", wordsAlways && "flex-wrap")}>
        <div className={cn("flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-sm text-muted-foreground transition-colors duration-(--duration-quick) ease-out hover:bg-foreground/5 hover:text-sidebar-foreground", wordsAlways && "min-w-full")}>
          <Search className="size-3.5 shrink-0" />
          <input
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onSearchKeyDown}
            placeholder="Search"
            aria-label="Search conversations"
            className="min-w-0 flex-1 bg-transparent text-sm text-sidebar-foreground outline-none placeholder:text-muted-foreground"
          />
          {searching ? (
            <Button
              type="button"
              variant="quiet"
              size="icon-xs"
              aria-label="Clear search"
              familiar
              onClick={() => {
                setQuery("");
                searchRef.current?.focus();
              }}
            >
              <X />
            </Button>
          ) : null}
        </div>
        {/* With words printed the two buttons are wider than a phone's list: they wrap instead of running past its edge. */}
        <div className={cn("flex items-center", wordsAlways ? "min-w-0 max-w-full flex-wrap" : "shrink-0")}>
          <HeaderIconButton
            label="New house"
            onClick={onNewHouse}
            testId="new-house"
          >
            <Plus className="size-3.5" />
          </HeaderIconButton>
          <HeaderIconButton
            label="New conversation"
            onClick={onNewThread}
            testId="new-thread"
          >
            <SquarePen className="size-3.5" />
          </HeaderIconButton>
        </div>
      </div>
      <ul
        className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto hearth-overlay-scroll px-1.5 pb-3"
        role="listbox"
        aria-label="Conversations"
        onFocus={() => setListFocused(true)}
        onBlur={() => setListFocused(false)}
        onMouseLeave={() => {
          setCursorKey(null);
        }}
        onKeyDown={(e) => {
          if (filtered.length === 0) return;
          if (e.key === "ArrowDown") {
            e.preventDefault();
            moveCursor(1);
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            moveCursor(-1);
          } else if (e.key === "Enter") {
            activateCursor();
          } else if (e.key === "F2") {
            const item =
              navigableIndex >= 0 ? filtered[navigableIndex] : undefined;
            if (item) startRename(item);
          }
        }}
        tabIndex={0}
      >
        {groups.length === 0 ? (
          <li className="px-2 py-6 text-center text-xs text-muted-foreground">
            {emptyCopy}
          </li>
        ) : (
          groups.map((group) => (
            <li key={group.projectId} role="presentation" className="[&:not(:first-child)]:mt-2">
              <ul role="group" aria-label={group.projectName}>
                <HouseHeader
                  house={{ id: group.projectId, name: group.projectName }}
                  onNewThreadIn={onNewThreadIn}
                  onRename={setRenamingHouse}
                  onDuplicate={onDuplicateHouse}
                  onDelete={setDeletingHouse}
                />
                {group.threads.length > 0 ? (
                  group.threads.map(renderRow)
                ) : (
                  <li>
                    <Button
                      type="button"
                      variant="ghost"
                      data-house-start={group.projectId}
                      onClick={() => onNewThreadIn(group.projectId)}
                      className="h-8 w-full min-w-0 justify-start rounded-md ps-5 pe-2 text-left text-sm font-normal text-muted-foreground hover:bg-foreground/[0.035] hover:text-sidebar-foreground pointer-coarse:h-auto pointer-coarse:min-h-touch"
                    >
                      {w.t("shell:sidebar.startConversation")}
                    </Button>
                  </li>
                )}
              </ul>
            </li>
          ))
        )}
      </ul>
      {/* Settings at the foot of the list, where it stays put however long the list grows. */}
      <div className="shrink-0 border-t border-foreground/[0.06] px-1.5 py-1.5">
        <SettingsButton />
      </div>
      <RenameHouseDialog
        house={renamingHouse}
        onClose={() => setRenamingHouse(null)}
        onRename={onRenameHouse}
      />
      <DeleteHouseDialog
        house={deletingHouse}
        onClose={() => setDeletingHouse(null)}
        onDelete={onDeleteHouse}
      />
    </aside>
  );
}

/**
 * A house's name above its conversations, with its own menu: start a conversation in it, rename it, copy it, delete it.
 * The menu also opens on a right-click on the name.
 */
function HouseHeader({
  house,
  onNewThreadIn,
  onRename,
  onDuplicate,
  onDelete,
}: {
  house: { id: string; name: string };
  onNewThreadIn: ThreadSidebarHandlers["onNewThreadIn"];
  onRename: (house: { id: string; name: string }) => void;
  onDuplicate: ThreadSidebarHandlers["onDuplicateHouse"];
  onDelete: (house: { id: string; name: string }) => void;
}) {
  const w = useWords();
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <li
      role="presentation"
      data-house-header={house.id}
      data-menu-open={menuOpen ? "true" : "false"}
      className="flex h-7 min-w-0 items-center gap-1 ps-5 pe-2"
      onContextMenu={(event) => {
        event.preventDefault();
        setMenuOpen(true);
      }}
    >
      <span className="min-w-0 flex-1 truncate text-xs font-medium text-muted-foreground/60">
        {house.name}
      </span>
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="quiet"
            size="icon-xs"
            data-house-menu
            aria-label={w.t("shell:sidebar.houseActions", { name: house.name })}
          >
            <MoreHorizontal />
            {/* Its own words, so that where words are printed it stays the icon: the name is read, not shown on every house. */}
            <span className="sr-only">{w.t("shell:sidebar.more")}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-48" data-hearth-house-menu>
          <DropdownMenuItem onClick={() => onNewThreadIn(house.id)}>
            <SquarePen /> {w.t("shell:sidebar.newConversationHere")}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => onRename(house)}>
            <Pencil /> {w.t("shell:sidebar.renameHouse")}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => void onDuplicate(house.id)}>
            <Copy /> {w.t("shell:sidebar.copyHouse")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={() => onDelete(house)}>
            <Trash2 /> {w.t("shell:sidebar.deleteHouse")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}

function SidebarRow({
  thread,
  active,
  highlighted,
  isRenaming,
  renameValue,
  onRenameValueChange,
  onCommitRename,
  onCancelRename,
  onSelect,
  onStartRename,
  onDelete,
}: {
  thread: ShellThread;
  active: boolean;
  highlighted: boolean;
  isRenaming: boolean;
  renameValue: string;
  onRenameValueChange: (value: string) => void;
  onCommitRename: () => void;
  onCancelRename: () => void;
  onSelect: ThreadSidebarHandlers["onSelect"];
  onStartRename: (thread: ShellThread) => void;
  onDelete: ThreadSidebarHandlers["onDelete"];
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <li>
      <div
        role="option"
        aria-selected={active}
        data-thread-item={thread.id}
        data-thread-project={thread.projectId}
        data-menu-open={menuOpen ? "true" : "false"}
        className={cn(
          // One line per conversation: [dot margin] title ........ age. Nothing in it can push the row wider.
          "relative flex h-8 w-full min-w-0 cursor-pointer items-center gap-2 rounded-md ps-5 pe-2 text-left text-sm select-none pointer-coarse:h-auto pointer-coarse:min-h-touch transition-colors duration-(--duration-quick) ease-out",
          active
            ? "bg-foreground/[0.08] font-medium text-sidebar-foreground dark:bg-sidebar-accent dark:text-sidebar-accent-foreground"
            : highlighted
              ? "bg-foreground/[0.035]"
              : "text-sidebar-foreground hover:bg-foreground/[0.035]",
        )}
        onClick={() => onSelect(thread.id, thread.projectId)}
        onDoubleClick={() => onStartRename(thread)}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenuOpen(true);
        }}
      >
        {isRenaming ? (
          <input
            autoFocus
            value={renameValue}
            onChange={(e) => onRenameValueChange(e.target.value)}
            onBlur={onCommitRename}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                onCommitRename();
              }
              if (e.key === "Escape") {
                e.preventDefault();
                onCancelRename();
              }
            }}
            className="min-w-0 flex-1 rounded bg-background px-1 py-0.5 text-sm outline-none ring-1 ring-ring"
            aria-label="Conversation name"
          />
        ) : (
          <Button
            type="button"
            variant="ghost"
            className="h-full min-w-0 flex-1 justify-start rounded-none px-0 py-0 text-left font-normal whitespace-normal hover:bg-transparent pointer-coarse:h-auto pointer-coarse:px-0 pointer-coarse:py-1"
            onClick={() => onSelect(thread.id, thread.projectId)}
          >
            <span
              className={cn(
                // On a finger a long name gets two lines before it is cut.
                "min-w-0 flex-1 truncate text-sm pointer-coarse:line-clamp-2 pointer-coarse:whitespace-normal",
                // A conversation nobody has named yet is the placeholder, so it reads a step quieter than a named one, but never
                // the faintest: one that needs a look (it has a dot) is drawn as bright as any.
                thread.untitled && !active && thread.status === "idle" && "text-muted-foreground",
              )}
            >
              {thread.title}
            </span>
          </Button>
        )}
        {isRenaming ? null : <StatusDot status={thread.status} />}
        {isRenaming ? null : (
          <RowMeta
            thread={thread}
            menuOpen={menuOpen}
            onMenuOpenChange={setMenuOpen}
            onRename={() => onStartRename(thread)}
            onDelete={onDelete}
          />
        )}
      </div>
    </li>
  );
}

function RowMeta({
  thread,
  menuOpen,
  onMenuOpenChange,
  onRename,
  onDelete,
}: {
  thread: ShellThread;
  menuOpen: boolean;
  onMenuOpenChange: (open: boolean) => void;
  onRename: () => void;
  onDelete: ThreadSidebarHandlers["onDelete"];
}) {
  const w = useWords();
  const [copiedId, setCopiedId] = useState(false);
  return (
    // Where the pointer is a finger there is no hover to swap the age for the menu: they sit side by side.
    <span className="relative ml-auto flex h-6 w-7 shrink-0 items-center justify-end pointer-coarse:w-auto pointer-coarse:gap-1">
      <span
        data-thread-time
        title={formatWhenFull(thread.updatedAt, { locale: BROWSER_FORMAT_LOCALE })}
        className="text-micro tabular-nums text-muted-foreground/60 transition-opacity duration-(--duration-quick) ease-out"
      >
        {compactAge(thread.updatedAt)}
      </span>
      <DropdownMenu open={menuOpen} onOpenChange={onMenuOpenChange}>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="quiet"
            size="icon-xs"
            data-thread-menu
            className="absolute inset-y-0 right-0 h-full focus:opacity-100 pointer-coarse:static pointer-coarse:h-auto"
            aria-label="Conversation actions"
            onClick={(e) => e.stopPropagation()}
          >
            <MoreHorizontal />
            {/* Its own words, so that where words are printed it stays the icon: the name is read, not shown on every row. */}
            <span className="sr-only">{w.t("shell:sidebar.more")}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-36">
          <DropdownMenuItem
            onClick={(e) => {
              e.stopPropagation();
              onRename();
            }}
          >
            Rename
          </DropdownMenuItem>
          {process.env.NODE_ENV === "development" ? (
            <DropdownMenuItem
              data-hearth-copy-conversation-id
              onClick={(e) => {
                e.stopPropagation();
                void navigator.clipboard.writeText(thread.id).then(
                  () => {
                    setCopiedId(true);
                    window.setTimeout(() => setCopiedId(false), 2000);
                  },
                  () => setCopiedId(false),
                );
              }}
            >
              {copiedId ? "Copied conversation ID" : "Copy conversation ID"}
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem
            variant="destructive"
            onClick={(e) => {
              e.stopPropagation();
              onDelete(thread.id, thread.projectId);
            }}
          >
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  );
}
