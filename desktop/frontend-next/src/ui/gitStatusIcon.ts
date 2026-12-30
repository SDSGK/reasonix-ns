/** Git porcelain status as an icon, never a cryptic "??" glyph. */
export function gitStatusIcon(status: string): { name: "plus" | "edit" | "trash" | "moveFile" | "file"; label: string } {
  const s = (status || "M").trim();
  if (s.includes("?")) return { name: "plus", label: "new" };
  if (s.includes("D")) return { name: "trash", label: "deleted" };
  if (s.includes("R") || s.includes("C")) return { name: "moveFile", label: "renamed" };
  if (s.includes("A")) return { name: "plus", label: "added" };
  return { name: "edit", label: "modified" };
}
