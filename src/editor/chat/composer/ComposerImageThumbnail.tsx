"use client";

import { memo } from "react";

export const ComposerImageThumbnail = memo(function ComposerImageThumbnail({
  src,
  alt,
  className,
}: {
  src: string;
  alt: string;
  className?: string;
}) {
  return (
    // Data URLs from pasted pictures; next/image does not apply.
    <img src={src} alt={alt} className={className} />
  );
});
