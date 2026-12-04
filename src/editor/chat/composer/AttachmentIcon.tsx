import {
  BoxIcon,
  FileArchiveIcon,
  FileAudioIcon,
  FileCode2Icon,
  FileIcon,
  FileImageIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  FileVideoIcon,
} from "lucide-react";

export function AttachmentIcon({ name, className = "size-4" }: { name: string; className?: string }) {
  const extension = name.split(".").pop()?.toLowerCase();
  const Icon = extension === "pdf" || extension === "doc" || extension === "docx" || extension === "txt" || extension === "md"
    ? FileTextIcon
    : extension === "csv" || extension === "xls" || extension === "xlsx"
      ? FileSpreadsheetIcon
      : extension === "svg" || extension === "png" || extension === "jpg" || extension === "jpeg" || extension === "webp"
        ? FileImageIcon
        : extension === "zip" || extension === "rar" || extension === "7z"
          ? FileArchiveIcon
          : extension === "mp3" || extension === "wav" || extension === "ogg"
            ? FileAudioIcon
            : extension === "mp4" || extension === "mov" || extension === "webm"
              ? FileVideoIcon
              : extension === "obj" || extension === "stl" || extension === "ifc" || extension === "rvt" || extension === "dwg" || extension === "dxf" || extension === "glb" || extension === "gltf"
                ? BoxIcon
                : extension === "json" || extension === "xml" || extension === "html"
                  ? FileCode2Icon
                  : FileIcon;
  return <Icon aria-hidden="true" className={className} />;
}
