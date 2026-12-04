"use client";

import { createContext, useContext, type JSX } from "react";
import {
  $applyNodeReplacement,
  DecoratorNode,
  type LexicalNode,
  type NodeKey,
  type SerializedLexicalNode,
  type Spread,
} from "lexical";
import { ImageChip } from "@/editor/chat/ImageChip";

export interface ImageChipPayload {
  id: string;
  name: string;
  bytes: number;
}

/** The pictures of the open draft, so a chip can show its preview without carrying it. */
export const ComposerImagesContext = createContext<{
  sourceFor: (id: string) => string | undefined;
  open: (id: string) => void;
}>({ sourceFor: () => undefined, open: () => {} });

type SerializedImageChipNode = Spread<
  {
    image: ImageChipPayload;
    type: "hearth-image";
    version: 1;
  },
  SerializedLexicalNode
>;

function ComposerImageChip({ image }: { image: ImageChipPayload }) {
  const pictures = useContext(ComposerImagesContext);
  return (
    <ImageChip
      src={pictures.sourceFor(image.id)}
      name={image.name}
      bytes={image.bytes}
      surface="composer"
      onOpen={() => pictures.open(image.id)}
      className="mx-0.5 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-95 motion-safe:duration-150"
    />
  );
}

export class ImageChipNode extends DecoratorNode<JSX.Element> {
  __image: ImageChipPayload;

  static getType(): string {
    return "hearth-image";
  }

  static clone(node: ImageChipNode): ImageChipNode {
    return new ImageChipNode(node.__image, node.__key);
  }

  static importJSON(serialized: SerializedImageChipNode): ImageChipNode {
    return $createImageChipNode(serialized.image).updateFromJSON(serialized);
  }

  constructor(image: ImageChipPayload, key?: NodeKey) {
    super(key);
    this.__image = image;
  }

  exportJSON(): SerializedImageChipNode {
    return {
      ...super.exportJSON(),
      image: this.__image,
      type: "hearth-image",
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
    return `[${this.__image.name}]`;
  }

  isInline(): true {
    return true;
  }

  getImage(): ImageChipPayload {
    return this.__image;
  }

  decorate(): JSX.Element {
    return <ComposerImageChip image={this.__image} />;
  }
}

export function $createImageChipNode(image: ImageChipPayload): ImageChipNode {
  return $applyNodeReplacement(new ImageChipNode(image));
}

export function $isImageChipNode(node: LexicalNode | null | undefined): node is ImageChipNode {
  return node instanceof ImageChipNode;
}
