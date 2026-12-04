"use client";

import { cn } from "@/lib/cn";
import { useImagePreview } from "@/editor/chat/image/ExpandedImagePreview";
import { createIncrementalMarkdownPlugin } from "./markdown-incremental";
import "./markdown.css";
import { memo, useMemo, type ComponentProps, type KeyboardEvent, type MouseEvent } from "react";
import type { Components } from "react-markdown";
import ReactMarkdown from "react-markdown";
import rehypeHighlight, { type Options as RehypeHighlightOptions } from "rehype-highlight";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";

interface ChatMarkdownProps {
  text: string;
  className?: string;
  streaming?: boolean;
}

const sanitizeSchema = {
  ...defaultSchema,
  attributes: {
    ...defaultSchema.attributes,
    code: [...(defaultSchema.attributes?.code ?? []), "className"],
    pre: [...(defaultSchema.attributes?.pre ?? []), "className"],
    span: [...(defaultSchema.attributes?.span ?? []), "className"],
  },
} satisfies Parameters<typeof rehypeSanitize>[0];

const highlightOptions: RehypeHighlightOptions = {
  detect: false,
  plainText: ["text", "plain", "nohighlight", "nofence"],
};

function ChatMarkdownImage({ src, alt, className, ...props }: ComponentProps<"img">) {
  const openPreview = useImagePreview();
  const name = alt?.trim() || "Picture";
  const expand = (event: MouseEvent<HTMLImageElement> | KeyboardEvent<HTMLImageElement>) => {
    if (!openPreview || !src) return;
    if (event.currentTarget.closest("a")) return;
    event.preventDefault();
    event.stopPropagation();
    const root = event.currentTarget.closest(".chat-markdown");
    const imgs = [...(root?.querySelectorAll("img[data-hearth-picture]") ?? [])] as HTMLImageElement[];
    const images = imgs
      .map((img) => ({ src: img.currentSrc || img.getAttribute("src") || "", name: img.alt || "Picture" }))
      .filter((item) => item.src);
    const index = Math.max(0, imgs.indexOf(event.currentTarget));
    // ComponentProps<"img"> types src as string | Blob; the preview only
    // takes string URLs (markdown pictures are always URLs in practice).
    const fallback = typeof src === "string" && src ? [{ src, name }] : [];
    openPreview({
      images: images.length > 0 ? images : fallback,
      index: images.length > 0 ? index : 0,
    });
  };
  return (
    // Remote or data pictures in chat markdown.
    <img
      {...props}
      src={src}
      alt={name}
      data-hearth-picture=""
      className={cn(openPreview && "cursor-zoom-in", className)}
      role={openPreview ? "button" : undefined}
      tabIndex={openPreview ? 0 : undefined}
      aria-label={openPreview ? `View ${name}` : undefined}
      onClick={openPreview ? expand : undefined}
      onKeyDown={
        openPreview
          ? (event) => {
              if (event.key !== "Enter" && event.key !== " ") return;
              event.preventDefault();
              expand(event);
            }
          : undefined
      }
    />
  );
}

const markdownComponents: Components = {
  img: ChatMarkdownImage,
  a: ({ href, children, ...props }) => (
    <a href={href} target="_blank" rel="noopener noreferrer" {...props}>
      {children}
    </a>
  ),
  pre: ({ children, ...props }) => (
    <pre {...props} className={cn("overflow-x-auto rounded-md bg-muted/70 p-3 text-sm", props.className)}>
      {children}
    </pre>
  ),
  table: ({ children, ...props }) => (
    <div className="overflow-x-auto">
      <table {...props}>{children}</table>
    </div>
  ),
  code: ({ className, children, ...props }) => {
    const block = Boolean(className) || String(children).includes("\n");
    if (block) {
      return (
        <code className={cn("font-mono text-[0.8rem]", className)} {...props}>
          {children}
        </code>
      );
    }
    return (
      <code
        className={cn("rounded bg-muted px-1 py-px font-mono text-[0.85em]", className)}
        {...props}
      >
        {children}
      </code>
    );
  },
};

function splitStreamingMarkdown(text: string, streaming: boolean): { committed: string; tail: string } {
  if (!streaming) return { committed: text, tail: "" };
  const idx = text.lastIndexOf("\n\n");
  if (idx <= 0) return { committed: "", tail: text };
  return { committed: text.slice(0, idx), tail: text.slice(idx + 2) };
}

export function isPlainStreamingMarkdown(text: string): boolean {
  // Most deltas are ordinary prose. Wait for actual Markdown syntax before
  // paying the parser/reconciliation cost on every arriving token.
  return !/(?:^|\n)\s{0,3}(?:[#>*+-]\s|\d+[.)]\s|`{3}|~{3})|[`_[\]<>]|\*\*|__|!\[/.test(text);
}

const FrozenMarkdown = memo(function FrozenMarkdown({
  text,
  incremental,
}: {
  text: string;
  incremental: boolean;
}) {
  const remarkPlugins = useMemo(
    () =>
      (incremental
        ? [remarkGfm, remarkBreaks, createIncrementalMarkdownPlugin()]
        : [remarkGfm, remarkBreaks]) as NonNullable<ComponentProps<typeof ReactMarkdown>["remarkPlugins"]>,
    [incremental],
  );
  const rehypePlugins = useMemo(
    () =>
      [rehypeRaw, [rehypeSanitize, sanitizeSchema], [rehypeHighlight, highlightOptions]] as NonNullable<
        ComponentProps<typeof ReactMarkdown>["rehypePlugins"]
      >,
    [],
  );
  if (!text) return null;
  return (
    <ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} components={markdownComponents}>
      {text}
    </ReactMarkdown>
  );
});

export function ChatMarkdown({ text, className, streaming = false }: ChatMarkdownProps) {
  const plainStreaming = streaming && isPlainStreamingMarkdown(text);
  const { committed, tail } = splitStreamingMarkdown(text, streaming);
  const incrementalTail = streaming && /(?:^|\n) {0,3}(?:`{3}|~{3})/.test(text);

  return (
    <div
      className={cn("chat-markdown text-sm leading-relaxed text-foreground/85", className)}
      data-streaming={streaming ? "" : undefined}
    >
      {plainStreaming ? (
        <p className="whitespace-pre-wrap">{text}</p>
      ) : (
        <>
          {committed ? <FrozenMarkdown text={committed} incremental={false} /> : null}
          {tail || !committed ? (
            <FrozenMarkdown text={tail || text} incremental={incrementalTail} />
          ) : null}
        </>
      )}
    </div>
  );
}
