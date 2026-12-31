import type { UIAction } from "./actions";

export const AUTOMATION_ACTIONS: UIAction[] = [
  { id: "automation.open", kind: "view", target: "none", proof: "interaction" },
  { id: "automation.new", kind: "view", target: "none", proof: "interaction" },
  { id: "automation.assist", kind: "view", target: "none", proof: "interaction" },
  { id: "automation.submit", kind: "kernel-mutation", target: "none", proof: "authority-effect" },
  { id: "automation.tab", kind: "view", target: "entity", proof: "interaction" },
  { id: "automation.run-now", kind: "kernel-mutation", target: "entity", proof: "authority-effect" },
  { id: "automation.toggle", kind: "kernel-mutation", target: "entity", proof: "authority-effect" },
  { id: "automation.delete", kind: "destructive", target: "entity", proof: "interaction" },
  { id: "automation.template-use", kind: "view", target: "none", proof: "interaction" },
  { id: "automation.run-open", kind: "view", target: "entity", proof: "interaction" },
  { id: "automation.name", kind: "view", target: "none", proof: "interaction" },
  { id: "automation.prompt", kind: "view", target: "none", proof: "interaction" },
  { id: "automation.repeat", kind: "view", target: "none", proof: "interaction" },
  { id: "automation.time", kind: "view", target: "none", proof: "interaction" },
  { id: "automation.at", kind: "view", target: "none", proof: "interaction" },
  { id: "automation.scope", kind: "view", target: "none", proof: "interaction" },
  { id: "automation.permission", kind: "view", target: "none", proof: "interaction" },
  { id: "automation.unattended", kind: "view", target: "none", proof: "interaction" },
  { id: "automation.cancel", kind: "view", target: "none", proof: "interaction" },
  { id: "automation.drag", kind: "view", target: "none", proof: "interaction" },
];
