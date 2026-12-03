// What the right-hand column says a row is. A file and a command look nothing
// alike in what they do, and the menu is the only place that difference shows.
// It lives in its own file because the menu and the panel beside it both read
// it, and one of them is drawn by the other.
export const KIND: Record<string, string> = {
  builtin: "common.built_in",
  command: "chat.commands",
  skill: "settings.skills",
  subagent: "common.subagents",
  prompt: "MCP",
  file: "common.files",
  dir: "chat.folder",
  resource: "chat.resource",
  session: "common.session",
};
