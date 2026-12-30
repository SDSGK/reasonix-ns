import { useEffect, useState } from "react";
import { AUTOMATION_TEMPLATE_PROMPT } from "../port/automation";
import type { AgentPort } from "../port/port";
import { AutomationView } from "./AutomationView";

/** Keeps the sidebar automation count fresh and mounts the automation surface. */
export function useAutomationSurface(port: AgentPort) {
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState(0);
  useEffect(() => {
    let alive = true;
    const read = () => { void port.automations?.().then((b) => { if (alive) setCount(b.count); }).catch(() => {}); };
    read();
    const id = window.setInterval(read, 15000);
    return () => { alive = false; window.clearInterval(id); };
  }, [port]);
  return { open, setOpen, count };
}

export function AutomationSurface({ port, auto, startConversation, openPane, fail }: {
  port: AgentPort;
  auto: ReturnType<typeof useAutomationSurface>;
  startConversation: () => Promise<void>;
  openPane: (req: { sessionPath?: string }) => Promise<unknown>;
  fail: (err: unknown) => void;
}) {
  if (!auto.open) return null;
  return <AutomationView port={port} onClose={() => auto.setOpen(false)}
    onCreateWithModel={() => { auto.setOpen(false); void startConversation().then(() => window.setTimeout(() => window.dispatchEvent(new CustomEvent("rx-automation-template", { detail: AUTOMATION_TEMPLATE_PROMPT })), 250)).catch(fail); }}
    onOpenSession={(path) => { auto.setOpen(false); void openPane({ sessionPath: path }).catch(fail); }} />;
}
