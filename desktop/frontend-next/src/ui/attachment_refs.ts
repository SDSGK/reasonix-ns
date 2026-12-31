// Inline placeholders for files saved in the workspace's paste store. The
// textarea holds the reference token (@//<name>/), the model resolves it to
// .reasonix/attachments/<name>, and the UI draws it as a compact file chip.
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const IMAGE_RE = /\.(png|jpe?g|gif|webp|bmp|svg|tiff?)$/i;

export const ATTACHMENT_DIR = ".reasonix/attachments";

export function isAttachmentRefName(name: string): boolean {
  return NAME_RE.test(name) && !name.includes("..");
}

export const attachmentRefToken = (name: string) => `@//${name}/`;
export const attachmentRefLabel = (name: string) => `.${name}`;
export const attachmentRefPath = (name: string) => `${ATTACHMENT_DIR}/${name}`;
export const attachmentNameFromPath = (path: string) => path.replace(/\\/g, "/").split("/").filter(Boolean).at(-1) ?? path;
export const isImageAttachmentName = (name: string) => IMAGE_RE.test(name);

export interface AttachmentRefPart {
  kind: "ref";
  name: string;
  token: string;
  at: number;
}

// Splits a message into prose and inline attachment placeholders. Anything that
// is not a complete, clean @//<name>/ token stays literal text.
export function splitAttachmentRefs(text: string): Array<string | AttachmentRefPart> {
  const re = /(^|[^\w./-])@\/\/([A-Za-z0-9][A-Za-z0-9._-]*)\/(?![A-Za-z0-9._/-])/g;
  const out: Array<string | AttachmentRefPart> = [];
  let from = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const prefix = m[1];
    const name = m[2] ?? "";
    if (!isAttachmentRefName(name)) continue;
    const at = m.index + prefix.length;
    if (at > from) out.push(text.slice(from, at));
    out.push({ kind: "ref", name, token: attachmentRefToken(name), at });
    from = at + attachmentRefToken(name).length;
    re.lastIndex = from;
  }
  if (from < text.length) out.push(text.slice(from));
  return out.length > 0 ? out : [text];
}

export function attachmentRefNamesInText(text: string): string[] {
  const names: string[] = [];
  for (const part of splitAttachmentRefs(text)) {
    if (typeof part !== "string" && !names.includes(part.name)) names.push(part.name);
  }
  return names;
}
