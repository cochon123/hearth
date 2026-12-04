"use client";

import type { JSX } from "react";
import {
  $applyNodeReplacement,
  DecoratorNode,
  type LexicalNode,
  type NodeKey,
  type SerializedLexicalNode,
  type Spread,
} from "lexical";
import type { MentionItem } from "@/editor/ai/suggestions";
import { MentionChip } from "@/editor/chat/MentionChip";

type MentionPayload = Pick<MentionItem, "kind" | "ids" | "label">;

type SerializedMentionNode = Spread<
  {
    mention: MentionPayload;
    type: "hearth-mention";
    version: 1;
  },
  SerializedLexicalNode
>;

export class MentionNode extends DecoratorNode<JSX.Element> {
  __mention: MentionPayload;

  static getType(): string {
    return "hearth-mention";
  }

  static clone(node: MentionNode): MentionNode {
    return new MentionNode(node.__mention, node.__key);
  }

  static importJSON(serialized: SerializedMentionNode): MentionNode {
    return $createMentionNode(serialized.mention).updateFromJSON(serialized);
  }

  constructor(mention: MentionPayload, key?: NodeKey) {
    super(key);
    this.__mention = mention;
  }

  exportJSON(): SerializedMentionNode {
    return {
      ...super.exportJSON(),
      mention: this.__mention,
      type: "hearth-mention",
      version: 1,
    };
  }

  createDOM(): HTMLElement {
    const span = document.createElement("span");
    span.className = "relative inline-flex items-center align-middle leading-none";
    return span;
  }

  updateDOM(): false {
    return false;
  }

  getTextContent(): string {
    return `@${this.__mention.label}`;
  }

  isInline(): true {
    return true;
  }

  getMention(): MentionPayload {
    return this.__mention;
  }

  decorate(): JSX.Element {
    const mention = this.__mention;
    return (
      <MentionChip
        kind={mention.kind}
        ids={mention.ids}
        label={mention.label}
        surface="composer"
        className="mx-0.5 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-95 motion-safe:duration-150"
      />
    );
  }
}

export function $createMentionNode(mention: MentionPayload): MentionNode {
  return $applyNodeReplacement(new MentionNode(mention));
}

export function $isMentionNode(node: LexicalNode | null | undefined): node is MentionNode {
  return node instanceof MentionNode;
}
