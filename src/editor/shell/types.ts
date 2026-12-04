export type ShellThreadStatus = "idle" | "running" | "attention" | "error";

export interface ShellThread {
  id: string;
  title: string;
  updatedAt: number;
  status: ShellThreadStatus;
  projectId: string;
  projectName: string;
  /** Nothing has named it yet: `title` is the placeholder, which the list shows quietly. */
  untitled?: boolean;
}

export interface ShellProject {
  id: string;
  name: string;
}

export function sameShellThread(
  thread: Pick<ShellThread, "id" | "projectId">,
  ref: Pick<ShellThread, "id" | "projectId">,
): boolean {
  return thread.id === ref.id && thread.projectId === ref.projectId;
}

export interface ThreadSidebarHandlers {
  threads: ShellThread[];
  activeThreadId: string | null;
  houses: ShellProject[];
  activeProjectId: string;
  onNewHouse: () => void;
  /** Opens that house (when it is not the open one) and starts a new conversation in it. */
  onNewThreadIn: (houseId: string) => void;
  onRenameHouse: (id: string, name: string) => Promise<void> | void;
  /** Makes a copy of the house and opens it. */
  onDuplicateHouse: (id: string) => Promise<void> | void;
  onDeleteHouse: (id: string) => Promise<void> | void;
  onNewThread: () => void;
  onSelect: (id: string, projectId: string) => void;
  onRename: (id: string, title: string, projectId: string) => void;
  onDelete: (id: string, projectId: string) => void;
}

export type ShellLayoutState = "draft" | "docked" | "expanded";
