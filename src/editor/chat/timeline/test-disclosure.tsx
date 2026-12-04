import { useMemo, useState, type ReactNode } from "react";
import { TimelineDisclosureContext, type TimelineDisclosure } from "./timeline-context";

function toggled(current: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(current);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/** Open/close state for rows rendered on their own in tests. */
export function TestDisclosure({ children }: { children: ReactNode }) {
  const [groups, setGroups] = useState<ReadonlySet<string>>(() => new Set());
  const [folds, setFolds] = useState<ReadonlySet<string>>(() => new Set());
  const [details, setDetails] = useState<ReadonlySet<string>>(() => new Set());
  const [stepScroll] = useState(() => new Map<string, number>());
  const value = useMemo<TimelineDisclosure>(
    () => ({
      expandedGroupIds: groups,
      expandedFoldIds: folds,
      openDetailIds: details,
      onToggleGroup: (id) => setGroups((current) => toggled(current, id)),
      onToggleFold: (id) => setFolds((current) => toggled(current, id)),
      onToggleDetail: (id) => setDetails((current) => toggled(current, id)),
      stepScroll,
    }),
    [details, folds, groups, stepScroll],
  );
  return <TimelineDisclosureContext value={value}>{children}</TimelineDisclosureContext>;
}
