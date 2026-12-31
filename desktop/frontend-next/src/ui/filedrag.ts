import type { DragEvent } from "react";
import { attachmentRefToken, isAttachmentRefName } from "./attachment_refs";

export const PATH_TYPE = "application/x-reasonix-path";
// A pasted file dragged out of the workbench's paste manager: carries the
// attachment name only, so the drop references the stored copy in place.
export const ATTACHMENT_TYPE = "application/x-reasonix-attachment";

export function workspaceDrag(root: string | undefined, path: string) {
  return {
    draggable: !!root,
    onDragStart: (event: DragEvent<HTMLElement>) => {
      if (!root) return;
      const absolute = root.replace(/[\\/]+$/, "") + "/" + path;
      event.dataTransfer.effectAllowed = "copy";
      event.dataTransfer.setData(PATH_TYPE, absolute);
      event.dataTransfer.setData("text/plain", absolute);
    },
  };
}

export function attachmentDrag(name: string) {
  const ok = isAttachmentRefName(name);
  return {
    draggable: ok,
    onDragStart: (event: DragEvent<HTMLElement>) => {
      if (!ok) return;
      event.dataTransfer.effectAllowed = "copy";
      event.dataTransfer.setData(ATTACHMENT_TYPE, name);
      event.dataTransfer.setData("text/plain", attachmentRefToken(name));
    },
  };
}
