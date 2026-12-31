import { t } from "../i18n";
import type { Attachment } from "../port/port";
import type { PasteChip } from "./pastekeep";

// What is riding along with this turn. An attachment travels as bytes or a path
// the kernel already saved; a long paste is held out of the box so eight hundred
// lines of log do not become the composer.
export type Chip =
  | {
      k: "attachment";
      id: string;
      name: string;
      state: "adding" | "ready" | "failed";
      a?: Attachment;
      blob?: File;
      url?: string;
      error?: string;
      /** Inserted into the box as an @//name/ placeholder too; the card above
       *  the box and the inline chip then stay in step. */
      inBox?: boolean;
    }
  | PasteChip
  | { k: "quote"; id: string; body: string; turn?: number; source?: string; lines: number }
  | { k: "session"; id: string; session: string; title: string };

export function chipName(c: Chip): string {
  if (c.k === "session") return c.title;
  if (c.k === "quote" && c.source) return t("composer.quote_name", { name: c.source.split("/").at(-1) ?? c.source });
  if (c.k === "quote") return c.turn === undefined ? t("composer.quoting_a_reply") : t("composer.quoting_turn_n", { n: c.turn });
  return c.k === "paste" ? c.name ?? t("composer.pasted_text") : c.name;
}

// Provider-visible quotes use the kernel's turn identity when available.
export function quoteBlock(c: Extract<Chip, { k: "quote" }>): string {
  // The path is a file name the workspace chose, so it cannot end the line or close the bracket.
  const where = c.source?.replace(/[\u0000-\u001f\u007f\u2028\u2029[\]]/g, " ").trim();
  const head = where
    ? `[Quoting text selected in the workspace file ${where}.]`
    : c.turn === undefined
      ? "[Quoting an earlier assistant reply in this conversation.]"
      : `[Quoting the assistant reply from turn ${c.turn}.]`;
  return [head, ...c.body.split("\n").map((line) => `> ${line}`)].join("\n");
}

export function isPicture(c: Chip): boolean {
  return c.k === "attachment" && (c.a?.image === true || (c.a?.image !== false && c.blob?.type.startsWith("image/") === true));
}

export function releaseChip(c: Chip) {
  if (c.k === "attachment" && c.url) URL.revokeObjectURL(c.url);
}

let chipSeq = 0;
export const chipId = () => `c${++chipSeq}`;

// 发出后的折叠段走「正文里的标记」，而不是给 wire 加字段：useSubmit 把
// onSubmit 的 text 原文 dispatch 成 user item，历史重读也只保留 text。
// 标记像已有的 <skill-pin> 一样随正文走，渲染层认得它，模型仍能读到全文。
// id 是一次发送的 nonce，chars 是正文长度：解析时先按 chars 取正文，再认
// 结束标记，所以正文里出现同样的标记也不会提前闭合。
export type HeldKind = "paste" | "quote";
export interface HeldSegment {
  kind: HeldKind;
  id: string;
  body: string;
  lines: number;
}

const HEAD = "<!--reasonix:held ";
const END = "<!--reasonix:held-end ";
let heldSeq = 0;
const heldId = () => `h${Date.now().toString(36)}${(++heldSeq).toString(36)}`;

export function wrapHeld(kind: HeldKind, body: string, id = heldId()): string {
  return `${HEAD}${kind} ${id} ${body.length}-->\n${body}\n${END}${id}-->`;
}

// 引用在正文里保留 kernel 的 [Quoting…] 头和 ">" 行，模型读到的和以前一样；
// 展开给人看时去掉这两层，展示的是被选中的原文。
export function heldDisplayBody(seg: HeldSegment): string {
  if (seg.kind !== "quote") return seg.body;
  return seg.body.split("\n")
    .filter((line, i) => !(i === 0 && line.startsWith("[Quoting")))
    .map((line) => line.replace(/^> ?/, ""))
    .join("\n");
}

export function plainHeldText(text: string): string {
  return splitHeld(text).map((part) => typeof part === "string" ? part : heldDisplayBody(part)).join("");
}

// 只认完整的首尾对；残缺的标记（用户手打、旧版本留下）按普通正文字面呈现。
export function splitHeld(text: string): Array<string | HeldSegment> {
  const parts: Array<string | HeldSegment> = [];
  let at = 0;
  const pushPlain = (s: string) => {
    if (!s) return;
    const last = parts[parts.length - 1];
    if (typeof last === "string") parts[parts.length - 1] = last + s;
    else parts.push(s);
  };
  while (at < text.length) {
    const head = text.indexOf(HEAD, at);
    if (head < 0) { pushPlain(text.slice(at)); break; }
    const headEnd = text.indexOf("-->", head + HEAD.length);
    if (headEnd < 0) { pushPlain(text.slice(at)); break; }
    const meta = text.slice(head + HEAD.length, headEnd).split(" ");
    const [kind, id, size] = meta;
    if ((kind !== "paste" && kind !== "quote") || !id || !/^\d+$/.test(size ?? "")) {
      pushPlain(text.slice(at, headEnd + 3));
      at = headEnd + 3;
      continue;
    }
    const bodyAt = headEnd + 4; // 头标记后的那个换行
    if (text[headEnd + 3] !== "\n") { pushPlain(text.slice(at, headEnd + 3)); at = headEnd + 3; continue; }
    const body = text.slice(bodyAt, bodyAt + Number(size));
    const tail = `${END}${id}-->`;
    if (body.length !== Number(size) || text.slice(bodyAt + body.length, bodyAt + body.length + 1) !== "\n" || text.slice(bodyAt + body.length + 1, bodyAt + body.length + 1 + tail.length) !== tail) {
      pushPlain(text.slice(at, headEnd + 3));
      at = headEnd + 3;
      continue;
    }
    pushPlain(text.slice(at, head));
    parts.push({ kind, id, body, lines: body === "" ? 0 : body.split("\n").length });
    at = bodyAt + body.length + 1 + tail.length;
  }
  return parts.length ? parts : [text];
}
