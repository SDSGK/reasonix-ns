import { useCallback, useEffect, useState } from "react";
import type { AgentPort } from "../port/port";
import type { EnvironmentReport } from "../port/environment";
import { HttpError } from "../port/port";
import { t } from "../i18n";
import { Group } from "./Group";
import { SectionCard } from "./SectionCard";
import { StudioIcon } from "./StudioIcon";
import { copyText } from "./CopyButton";

// A read-only view of what startup detection told the model. The first load
// reads the snapshot boot wrote; "re-probe" asks the kernel to observe now and
// refresh that snapshot, so the page can settle a "I installed it but the model
// says no" disagreement with current evidence.
export function EnvironmentSettings({ port }: { port: AgentPort }) {
  const [report, setReport] = useState<EnvironmentReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [unavailable, setUnavailable] = useState(false);

  const load = useCallback(() => {
    let live = true;
    setUnavailable(false);
    void port.environment().then((value) => { if (live) setReport(value); }).catch((e: unknown) => {
      if (live) setUnavailable(e instanceof HttpError && [404, 405, 501, 503].includes(e.status));
    });
    return () => { live = false; };
  }, [port]);

  useEffect(load, [load]);

  const reprobe = async () => {
    setBusy(true);
    try {
      setReport(await port.refreshEnvironment());
      setUnavailable(false);
    } catch (e: unknown) {
      if (e instanceof HttpError && [404, 405, 501, 503].includes(e.status)) setUnavailable(true);
    } finally {
      setBusy(false);
    }
  };

  const copyPrompt = () => {
    if (!report) return;
    void copyText(report.prompt).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    });
  };

  return (
    <SectionCard title={t("settings.local_environment")} hint={t("settings.local_environment_desc")}>
      <Group
        id="environment"
        title={t("settings.detected_runtimes")}
        action={
          <span className="env-actions">
            <button className="act" type="button" data-action="environment.copy" disabled={!report} onClick={copyPrompt}>
              <StudioIcon name={copied ? "check" : "copy"} />
              {t(copied ? "common.copied" : "settings.copy_for_model")}
            </button>
            <button className="act" type="button" data-action="environment.reprobe" disabled={busy} onClick={() => void reprobe()}>
              <StudioIcon name="refresh" />
              {t(busy ? "settings.reprobing" : "settings.reprobe")}
            </button>
          </span>
        }
      >
        {unavailable && <p className="empty" role="status">{t("settings.environment_unavailable")}</p>}
        {report && !unavailable && (
          <>
            {!report.enabled && <p className="note" role="status">{t("settings.environment_disabled_note")}</p>}
            <div className="env-runtimes">
              {report.runtimes.length === 0 && <p className="empty">{t("settings.not_detected")}</p>}
              {report.runtimes.map((r) => (
                <div className="env-runtime" key={r.binary} data-found={r.found ? "" : undefined} data-offpath={r.offPath ? "" : undefined}>
                  <span className="env-name">{r.binary}</span>
                  <span className="env-version">{r.found ? (r.version || t("app.action")) : t("settings.not_detected")}</span>
                  {r.offPath && <span className="env-flag">{t("settings.installed_not_on_path")}</span>}
                  {r.path && <span className="env-path" title={r.path}>{r.path}</span>}
                  {r.otherVersions && r.otherVersions.length > 0 && (
                    <span className="env-others">{t("settings.other_versions")}: {r.otherVersions.join(", ")}</span>
                  )}
                </div>
              ))}
            </div>
            <div className="env-inputs">
              <div><span className="env-key">{t("settings.probe_commands")}</span><span className="env-val">{report.probes.join(", ")}</span></div>
              <div><span className="env-key">{t("settings.extra_paths")}</span><span className="env-val">{report.extraPaths?.length ? report.extraPaths.join(", ") : t("settings.no_extra_paths")}</span></div>
              <div><span className="env-key">{t("settings.operating_system")}</span><span className="env-val">{report.os}</span></div>
            </div>
            <p className="hint">{t("settings.environment_prompt_hint")}</p>
            <pre className="env-prompt">{report.prompt}</pre>
          </>
        )}
      </Group>
    </SectionCard>
  );
}
