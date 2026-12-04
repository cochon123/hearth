"use client";

import { CheckIcon } from "lucide-react";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { PanelTitle } from "@/components/ui/panel";
import { cn } from "@/lib/cn";
import { WAITING_FOR_YOU } from "./copy";
import type { TimelineRow } from "./types";

type QuestionRow = Extract<TimelineRow, { kind: "question" }>;

export const QuestionPanel = memo(function QuestionPanel({
  row,
  onAnswer,
}: {
  row: QuestionRow;
  onAnswer?: (requestId: string, answers: Record<string, { answers: string[] }>) => void;
}) {
  const questions = row.item.questions;
  const [index, setIndex] = useState(0);
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const active = questions[index];
  const advanceTimer = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (advanceTimer.current !== null) window.clearTimeout(advanceTimer.current);
    };
  }, []);

  const submit = useCallback(
    (next: Record<string, string[]>) => {
      if (!onAnswer) return;
      const answers: Record<string, { answers: string[] }> = {};
      for (const question of questions) {
        answers[question.id] = { answers: next[question.id] ?? [] };
      }
      onAnswer(row.requestId, answers);
    },
    [onAnswer, questions, row.requestId],
  );

  const choose = useCallback(
    (questionId: string, value: string) => {
      const next = { ...picked, [questionId]: [value] };
      setPicked(next);
      if (index + 1 < questions.length) {
        if (advanceTimer.current !== null) window.clearTimeout(advanceTimer.current);
        advanceTimer.current = window.setTimeout(() => setIndex((current) => current + 1), 150);
        return;
      }
      submit(next);
    },
    [index, picked, questions.length, submit],
  );

  if (!active) return null;

  return (
    <div
      data-question-row
      data-blocking={row.item.isBlocking ? "true" : "false"}
      className="rounded-xl border border-border/80 bg-card/80 px-3 py-2.5"
    >
      <PanelTitle>
        {WAITING_FOR_YOU}
        {questions.length > 1 ? ` · ${index + 1}/${questions.length}` : ""}
      </PanelTitle>
      {active.header ? <p className="mt-1 text-xs font-medium text-foreground/80">{active.header}</p> : null}
      <p className="mt-1 text-sm text-foreground/90">{active.question}</p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {(active.options ?? []).map((option, optionIndex) => {
          const value = option.label;
          const selected = picked[active.id]?.includes(value);
          return (
            <Button
              key={`${active.id}:${value}`}
              type="button"
              variant="chip"
              size="sm"
              onClick={() => choose(active.id, value)}
              className={cn(selected && "border-primary/40 bg-primary/10 text-foreground")}
            >
              {selected ? <CheckIcon className="size-3" aria-hidden /> : null}
              <span>{option.label}</span>
              {optionIndex < 9 ? (
                <kbd className="text-micro text-muted-foreground/70">{optionIndex + 1}</kbd>
              ) : null}
            </Button>
          );
        })}
      </div>
    </div>
  );
});
