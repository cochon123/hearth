/** A picture's name as a person reads it: "Recreation room.png" is "Recreation room" (the ending is a file's word, not theirs). */
export function pictureTitle(name: string): string {
  const shown = name.replace(/\.(png|jpe?g|gif|webp|avif|heic|heif|bmp|tiff?|svg)$/i, "").trim();
  return shown || name;
}
