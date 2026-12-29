import type { UIAction } from "./actions";

// The galaxy view is a client-side map of the projects this machine already
// knows. Opening it, moving between its pages, focusing a project and steering
// the canvas all change what is drawn, not what is stored — kernel mutations
// stay with the actions that actually write a file or a session.
export const GALAXY_ACTIONS: UIAction[] = [
  { id: "console.galaxy.open", kind: "view", target: "none", proof: "interaction" },
  { id: "console.galaxy.back", kind: "view", target: "none", proof: "interaction" },
  { id: "console.galaxy.home", kind: "view", target: "none", proof: "interaction" },
  { id: "console.galaxy.catalog", kind: "view", target: "none", proof: "interaction" },
  { id: "console.galaxy.settings", kind: "view", target: "none", proof: "interaction" },
  { id: "console.galaxy.manual", kind: "view", target: "none", proof: "interaction" },
  { id: "console.galaxy.stop-all", kind: "kernel-mutation", target: "none", proof: "authority-effect" },
  { id: "galaxy.focus", kind: "view", target: "entity", proof: "interaction" },
  { id: "galaxy.canvas.interact", kind: "view", target: "none", proof: "interaction" },
  { id: "galaxy.detail.copy-url", kind: "interaction", target: "none", proof: "interaction" },
  { id: "galaxy.detail.restore-inherited", kind: "view", target: "none", proof: "interaction" },
  { id: "galaxy.detail.context-path", kind: "view", target: "none", proof: "interaction" },
  { id: "galaxy.detail.build-script", kind: "view", target: "none", proof: "interaction" },
  { id: "galaxy.connect", kind: "interaction", target: "none", proof: "interaction" },
  { id: "galaxy.settings.pick-folder", kind: "shell-native", target: "none", proof: "browser" },
];
