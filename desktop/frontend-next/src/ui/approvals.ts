import { t } from "../i18n";
import type { ApprovalMode } from "../port/port";

// One table for every surface that names an approval mode: the composer menu,
// Settings and the shelf.
//
// 「全部放行」is two things the kernel holds apart: the mode that stops asking
// (yolo) and the sandbox tier that fences commands (the bash tier in the
// config). The menu offers both ends, so a person can have the permissions
// waived with the jail standing, or have the jail come down as well.
//
// 「不询问」is gone from the list. The kernel maps it to Deny, so every
// operation that needed a permission was quietly not done — a mode that reads
// as "no questions" but delivers no work. The kernel still accepts the value
// from an older configuration, so it keeps a name to show; it is simply not
// something a person can pick any more.
export interface PermissionRow {
  /** The kernel mode this row sets. */
  mode: ApprovalMode;
  /** Whether the row also takes the sandbox down with it. */
  breaksSandbox: boolean;
  /** The i18n key of the row's name, and of the note under it. */
  name: string;
  note: string;
  /** Which group the row is drawn under. */
  risk: "low" | "high";
}

export const PERMISSION_ROWS: PermissionRow[] = [
  { mode: "ask", breaksSandbox: false, name: "safety.ask", note: "safety.asks_before_every_action", risk: "low" },
  { mode: "auto", breaksSandbox: false, name: "safety.auto_approve", note: "safety.low_risk_steps_proceed_writes", risk: "low" },
  { mode: "yolo", breaksSandbox: false, name: "safety.allow_all", note: "safety.stops_asking_only_for_a", risk: "high" },
  { mode: "yolo", breaksSandbox: true, name: "safety.allow_all_break_sandbox", note: "safety.allow_all_break_sandbox_note", risk: "high" },
];

// The kernel's own modes, for the surfaces that name a mode and nothing else:
// Settings' segmented choice and the shelf.
export const APPROVALS: [ApprovalMode, string, string][] = PERMISSION_ROWS
  .filter((row) => !row.breaksSandbox)
  .map((row) => [row.mode, row.name, row.note] as [ApprovalMode, string, string]);

// The row a mode stands for on a surface that names modes only: the sandbox
// half is a setting of its own, so it is not part of what the mode says.
export const plainRow = (mode: ApprovalMode): PermissionRow =>
  PERMISSION_ROWS.find((row) => row.mode === mode && !row.breaksSandbox) ?? PERMISSION_ROWS[0];

// What a session saved before the removal still says about itself. The tuple
// is the same shape as APPROVALS', so the name and the note stay in the same
// places: a retired mode read off a different table would answer the wrong
// half of the question.
const RETIRED: Partial<Record<ApprovalMode, [ApprovalMode, string, string]>> = {
  dontAsk: ["dontAsk", "safety.do_not_ask", "safety.no_approval_prompts_anything_needing"],
};

const row = (mode: ApprovalMode | undefined) =>
  APPROVALS.find(([id]) => id === mode) ?? (mode ? RETIRED[mode] : undefined);

export const approvalName = (mode: ApprovalMode | undefined, fallback = "safety.ask"): string =>
  t(row(mode)?.[1] ?? fallback);

export const approvalNote = (mode: ApprovalMode | undefined): string => t(row(mode)?.[2] ?? "");
