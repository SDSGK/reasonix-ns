import { useState } from "react";
import { AUTOMATION_TEMPLATE_PROMPT } from "../port/automation";
import { queueDraftTemplate } from "./drafts";
import type { AgentPort } from "../port/port";
import { AutomationView } from "./AutomationView";

/** Keeps the sidebar automation count fresh and mounts the automation surface. */
export function useAutomationSurface(port: AgentPort) {
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState(0);
  const show = () => {
    void port.automations?.().then((b) => setCount(b.count)).catch(() => {});
    setOpen(true);
  };
  return { open, setOpen, show, count, setCount };
}

export function AutomationSurface({ port, auto, startConversation, openPane, fail }: {
  port: AgentPort;
  auto: ReturnType<typeof useAutomationSurface>;
  startConversation: () => Promise<void>;
  openPane: (req: { sessionPath?: string }) => Promise<unknown>;
  fail: (err: unknown) => void;
}) {
  if (!auto.open) return null;
  return <AutomationView port={port} onCount={auto.setCount}
    onCreateWithModel={() => { auto.setOpen(false); queueDraftTemplate(AUTOMATION_TEMPLATE_PROMPT); void startConversation().catch(fail); }}
    onOpenSession={(path) => { auto.setOpen(false); void openPane({ sessionPath: path }).catch(fail); }} />;
}
