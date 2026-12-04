"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { ChevronLeftIcon, ChevronRightIcon, XIcon } from "lucide-react";
import { wrapExpandedImageIndex } from "@/editor/chat/composer/composer-logic";
import { pictureTitle } from "./picture-name";
import { ZoomableImage, type ZoomableImageHandle } from "./ZoomableImage";

export interface ExpandedImageItem {
  src: string;
  name: string;
}

export interface ExpandedImagePreviewState {
  images: ExpandedImageItem[];
  index: number;
}

const ImagePreviewContext = createContext<{
  open: (preview: ExpandedImagePreviewState) => void;
} | null>(null);

export function ImagePreviewProvider({ children }: { children: ReactNode }) {
  const [preview, setPreview] = useState<ExpandedImagePreviewState | null>(null);
  const open = useCallback((next: ExpandedImagePreviewState) => {
    if (next.images.length === 0) return;
    setPreview(next);
  }, []);
  const value = useMemo(() => ({ open }), [open]);
  return (
    <ImagePreviewContext.Provider value={value}>
      {children}
      <ExpandedImagePreview
        preview={preview}
        onClose={() => setPreview(null)}
        onIndexChange={(index) =>
          setPreview((current) => (current ? { ...current, index } : current))
        }
      />
    </ImagePreviewContext.Provider>
  );
}

export function useImagePreview(): ((preview: ExpandedImagePreviewState) => void) | null {
  return useContext(ImagePreviewContext)?.open ?? null;
}

export function ExpandedImagePreview({
  preview,
  onClose,
  onIndexChange,
}: {
  preview: ExpandedImagePreviewState | null;
  onClose: () => void;
  onIndexChange: (index: number) => void;
}) {
  const zoomableRef = useRef<ZoomableImageHandle>(null);
  if (!preview || preview.images.length === 0) return null;
  const current = preview.images[wrapExpandedImageIndex(preview.index, preview.images.length)]!;
  const multiple = preview.images.length > 1;

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented) return;
    if (zoomableRef.current?.pan(event.key)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (!multiple) return;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      onIndexChange(wrapExpandedImageIndex(preview.index - 1, preview.images.length));
      return;
    }
    if (event.key === "ArrowRight") {
      event.preventDefault();
      onIndexChange(wrapExpandedImageIndex(preview.index + 1, preview.images.length));
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        // "free": the dialog's default width cap (24rem) once held this box narrower than the picture, and the
        // picture then started at the box's left edge and spilled to the right of the window's middle.
        size="free"
        overlayClassName="bg-black/70 [-webkit-app-region:no-drag] supports-backdrop-filter:backdrop-blur-sm"
        className="max-h-[92vh] w-[92vw] max-w-[92vw] grid-cols-[minmax(0,1fr)] place-items-center overflow-visible border-0 bg-transparent p-0 text-white shadow-none ring-0 [-webkit-app-region:no-drag] [--media-width:min(92vw,56rem)] [--media-height:min(86vh,calc(100vh-8rem))]"
        data-hearth-picture-preview=""
        onKeyDown={onKeyDown}
        onClick={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        <DialogHeader className="sr-only">
          <DialogTitle>{pictureTitle(current.name)}</DialogTitle>
          <DialogDescription>Picture preview. Click a spot to zoom in, click again to return.</DialogDescription>
        </DialogHeader>
        <div className="relative isolate z-10 flex max-h-[92vh] max-w-[var(--media-width)] flex-col items-center">
          {multiple ? (
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              className="absolute inset-y-0 -left-12 z-10 my-auto rounded-full text-white hover:bg-white/10 hover:text-white"
              aria-label="Previous picture"
              onClick={() =>
                onIndexChange(wrapExpandedImageIndex(preview.index - 1, preview.images.length))
              }
            >
              <ChevronLeftIcon />
            </Button>
          ) : null}
          <div className="relative">
            <DialogClose asChild>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                className="absolute top-2 right-2 z-20 bg-black/50 text-white hover:bg-black/70 hover:text-white pointer-coarse:size-touch"
                aria-label="Close picture"
                familiar
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  onClose();
                }}
              >
                <XIcon />
              </Button>
            </DialogClose>
            <ZoomableImage
              ref={zoomableRef}
              key={`${preview.index}:${current.src}`}
              src={current.src}
              name={pictureTitle(current.name)}
            />
          </div>
          {multiple ? (
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              className="absolute inset-y-0 -right-12 z-10 my-auto rounded-full text-white hover:bg-white/10 hover:text-white"
              aria-label="Next picture"
              onClick={() =>
                onIndexChange(wrapExpandedImageIndex(preview.index + 1, preview.images.length))
              }
            >
              <ChevronRightIcon />
            </Button>
          ) : null}
          <p className="mt-2 max-w-[var(--media-width)] truncate px-1 text-center text-xs text-white/80">
            {pictureTitle(current.name)}
            {multiple ? ` (${wrapExpandedImageIndex(preview.index, preview.images.length) + 1}/${preview.images.length})` : ""}
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
