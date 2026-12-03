import { useEffect, useState } from "react";
import { t } from "../i18n";
import { reason } from "../i18n/kernel";
import type { AgentPort } from "../port/port";
import type { WikiSettings } from "../port/boundary";
import { SettingRow } from "./SettingRow";
import { Switch } from "./Switch";

// Whether a project's generated map of itself is put in front of the model on
// a turn. It ships on: the alternative is the model scanning a tree the host
// already walked, once per window.
export function ProjectWikiSettings({ port }: { port: AgentPort }) {
  const [state, setState] = useState<WikiSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    port.wikiSettings().then(setState).catch(() => setState(null));
  }, [port]);

  const save = async (inject: boolean) => {
    setBusy(true);
    setError("");
    try {
      setState(await port.saveWikiSettings({ inject }));
    } catch (e) {
      setError(reason(e));
    } finally {
      setBusy(false);
    }
  };

  if (!state) return null;
  return (
    <>
      <SettingRow id="project-wiki" title={t("data.project_wiki_inject")} desc={t("data.project_wiki_inject_desc")}>
        <Switch data-action="wiki.inject" on={state.inject} busy={busy} label={t("data.project_wiki_inject")} onClick={() => void save(!state.inject)} />
      </SettingRow>
      {error && <div className="why">{error}</div>}
    </>
  );
}
