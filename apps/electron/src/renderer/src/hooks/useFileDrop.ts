import { useState, type DragEvent } from "react";
import { api } from "../lib/api";

// a video dropped anywhere on the element; the sandboxed page gets its path from the preload (SPEC-130 R4)
function useFileDrop(onPath: (path: string) => void) {
  const [dragging, setDragging] = useState(false);
  const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes("Files");

  return {
    dragging,
    handlers: {
      onDragOver: (event: DragEvent) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
        setDragging(true);
      },
      onDragLeave: (event: DragEvent) => {
        // leaving into a child element isn't leaving the drop target
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
        setDragging(false);
      },
      onDrop: (event: DragEvent) => {
        event.preventDefault();
        setDragging(false);
        const file = event.dataTransfer.files[0];
        const path = file ? api.pathForFile(file) : "";
        if (path) onPath(path);
      },
    },
  };
}

export { useFileDrop };
