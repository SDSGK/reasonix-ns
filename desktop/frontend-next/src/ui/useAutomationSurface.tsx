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

export function AutomationSurface({ port, auto, startConversation, onOpenPane, fail }: {
  port: AgentPort;
  auto: ReturnType<typeof useAutomationSurface>;
  startConversation: () => Promise<void>;
  onOpenPane: (req: { root?: string; sessionPath?: string }) => Promise<unknown>;
  fail: (err: unknown) => void;
}) {
  if (!auto.open) return null;
  return <AutomationView port={port} onCount={auto.setCount} onClose={() => auto.setOpen(false)}
    onCreateWithModel={(workspace) => {
      auto.setOpen(false);
      queueDraftTemplate(AUTOMATION_TEMPLATE_PROMPT);
      // The setup chat runs in the automations folder so an omitted project
      // scope never silently binds the new task to whichever project is open.
      const openIn = (root?: string) => root ? onOpenPane({ root }) : startConversation();
      if (workspace) void openIn(workspace).catch(fail);
      else {
        const resolved = port.automations ? port.automations().then((b) => b.workspace).catch(() => undefined) : Promise.resolve(undefined);
        void resolved.then((root) => openIn(root)).catch(fail);
      }
    }}
    onOpenSession={(path) => { auto.setOpen(false); void onOpenPane({ sessionPath: path }).catch(fail); }} />;
}
