// modeleffort.tsx — the effort column that rides beside the model menu.
import type { ModelMode } from "../port/port";
import { EffortColumn } from "./EffortColumn";
import { effortMenu, routeEffortPick } from "./effort";

/** The reasoning level, picked from the menu's own aside so the model and its
 *  effort are chosen in one place. */
export function ModelEffortAside({ close, efforts, modelLb, effort, modes, declared, forcedThinking, onEffort, onMode, onSettings }: {
  close: () => void;
  efforts: string[];
  modelLb: string;
  effort?: string;
  modes?: ModelMode[];
  declared: boolean;
  forcedThinking: boolean;
  onEffort: (level: string) => void;
  onMode: (mode: string) => void;
  onSettings: (section: string) => void;
}) {
  return (
    <EffortColumn
      items={effortMenu(efforts, modelLb, "__effort-declare", modes, forcedThinking)}
      current={declared ? effort || "auto" : ""}
      onPick={(value) => {
        close();
        routeEffortPick(value, modes, {
          declare: () => onSettings("providers:effort-declare"),
          effort: onEffort,
          mode: onMode,
        });
      }}
    />
  );
}