import { t } from "../../i18n";
import { useEffect, useState } from "react";
import { host } from "../../port/host";
import { GALAXY_PALETTES, type GalaxyPaletteId } from "./palette";
import "./galaxy-pages.css";

export interface GalaxyFolder {
  id: string;
  name: string;
  path: string;
  enabled?: boolean;
}
export interface GalaxySettingsView {
  host?: string;
  port?: number;
  folders?: GalaxyFolder[];
  extraProjects?: string[];
  tomcatHome?: string;
  mavenHome?: string;
  mavenHomes?: string[];
  nodeHome?: string;
  nodeHomes?: string[];
  jdks?: Record<string, string>;
  defaultJdk?: string;
  defaultVmArgs?: string;
  defaultXmx?: string;
  defaultXms?: string;
  defaultBuildArgs?: string;
}
export interface GalaxyToolchain {
  tomcat?: string;
  maven?: string;
  mavenHomes?: string[];
  node?: string;
  nodeHomes?: string[];
  jdks?: Record<string, string>;
}
export interface GalaxySettingsProps {
  settings: GalaxySettingsView;
  toolchain?: GalaxyToolchain;
  palette?: GalaxyPaletteId;
  onPalette?: (id: GalaxyPaletteId) => void;
  onSave: (settings: GalaxySettingsView) => void;
  /** Persist a toolchain path immediately when picked, so the selection sticks
   *  even if a settings refresh later resets the local draft. */
  onSaveSettings?: (settings: GalaxySettingsView) => void;
  /** Optional live folder preview; E wires this to the console port. */
  onPreviewFolder?: (path: string) => void;
}

const newFolder = (): GalaxyFolder => ({ id: "", name: "", path: "", enabled: true });
// One definition for the status word, so a copy pass moves the comparison too.
const TOOL_FOUND = "已找到";

export function GalaxySettings({ settings, toolchain, palette = "nebula", onPalette, onSave, onSaveSettings, onPreviewFolder }: GalaxySettingsProps) {
  const [draft, setDraft] = useState<GalaxySettingsView>(settings);
  useEffect(() => setDraft(settings), [settings]);
  const [hintOpen, setHintOpen] = useState(true);
  useEffect(() => {
    if (!hintOpen) return;
    const timer = setTimeout(() => setHintOpen(false), 8000);
    return () => clearTimeout(timer);
  }, [hintOpen]);

  const patch = (key: keyof GalaxySettingsView, value: unknown) => setDraft((d) => ({ ...d, [key]: value }));
  // Toolchain paths are environment settings for the galaxy module: persist
  // them the moment they are picked so a later settings refresh cannot undo
  // the selection. The caller decides whether to reload the rest of the form.
  const commitToolchain = (next: GalaxySettingsView) => {
    setDraft(next);
    onSaveSettings?.(next);
  };
  const patchFolder = (index: number, next: Partial<GalaxyFolder>) =>
    setDraft((d) => ({ ...d, folders: (d.folders ?? []).map((f, i) => i === index ? { ...f, ...next } : f) }));
  const removeFolder = (index: number) => setDraft((d) => ({ ...d, folders: (d.folders ?? []).filter((_, i) => i !== index) }));
  const addFolder = () => setDraft((d) => ({ ...d, folders: [...(d.folders ?? []), newFolder()] }));
  const patchJdk = (name: string, value: string) =>
    setDraft((d) => ({ ...d, jdks: { ...(d.jdks ?? {}), [name]: value } }));
  const removeJdk = (name: string) =>
    setDraft((d) => {
      const jdks = { ...(d.jdks ?? {}) };
      delete jdks[name];
      return { ...d, jdks };
    });

  // A path typed or picked in this form is the strongest signal: show it as
  // found immediately rather than waiting for a save and a fresh probe.
  const draftPath = (key: "tomcatHome" | "mavenHome" | "nodeHome") => (draft[key] ?? "").trim();
  const tool = (key: keyof GalaxyToolchain): string => {
    const field = key === "tomcat" ? "tomcatHome" : key === "maven" ? "mavenHome" : key === "node" ? "nodeHome" : "";
    if (field && draftPath(field as "tomcatHome" | "mavenHome" | "nodeHome")) return TOOL_FOUND;
    const found = toolchain?.[key];
    return found === undefined ? "未检测" : found ? TOOL_FOUND : "缺失";
  };

  // Pick a directory from the native folder chooser; the field stays editable
  // so a path can also be typed or pasted by hand.
  const pickInto = (key: "tomcatHome" | "mavenHome" | "nodeHome") => async () => {
    const chosen = await host().pickFolder(draft[key] ?? "");
    if (chosen) patch(key, chosen);
  };
  const pickJdk = (name: string) => async () => {
    const chosen = await host().pickFolder(draft.jdks?.[name] ?? "");
    if (chosen) patchJdk(name, chosen);
  };

  return (
    <section className="studio-galaxy-page" data-page="settings" aria-label={t("星云设置")}>
      <header className="studio-galaxy-head">
        <div>
          <div className="studio-galaxy-eyebrow">{t("SETTINGS · 星云设置")}</div>
          <h1 className="studio-galaxy-title">{t("设置")}</h1>
          <p className="studio-galaxy-sub">{t("扫描文件夹、工具链路径与默认启动参数。")}</p>
        </div>
        <button className="studio-galaxy-btn" data-tone="primary" onClick={() => onSave(draft)}>{t("保存设置")}</button>
      </header>

      <div className="studio-galaxy-settings">
        <section className="studio-galaxy-panel">
          <div className="studio-galaxy-section-heading">
            <div><h2>{t("扫描文件夹")}</h2><p>{t("控制台在这些目录里寻找工程；添加前可以先预览会扫出什么。")}</p></div>
            <span className="studio-galaxy-pill">{(draft.folders ?? []).length}{t("个")}</span>
          </div>
          {(draft.folders ?? []).map((folder, i) => (
            <div className="studio-galaxy-folder-row" key={`${folder.id || "new"}-${i}`}>
              <input className="studio-galaxy-input" type="text" aria-label={t("文件夹别名")} placeholder={t("别名")}
                value={folder.name} onChange={(e) => patchFolder(i, { name: e.target.value })} />
              <input className="studio-galaxy-input" type="text" aria-label={t("文件夹绝对路径")} placeholder="/absolute/path"
                value={folder.path} onChange={(e) => patchFolder(i, { path: e.target.value })} />
              <label className="studio-galaxy-row studio-galaxy-dim" title={t("停用后不参与扫描")}>
                <input type="checkbox" checked={folder.enabled !== false}
                  onChange={(e) => patchFolder(i, { enabled: e.target.checked })} />{t("启用")}
              </label>
              {onPreviewFolder && <button className="studio-galaxy-btn" data-small="true" disabled={!folder.path} onClick={() => onPreviewFolder(folder.path)}>{t("预览")}</button>}
              <button className="studio-galaxy-btn" data-small="true" data-tone="danger" onClick={() => removeFolder(i)}>{t("移除")}</button>
            </div>
          ))}
          {(draft.folders ?? []).length === 0 && hintOpen && (
            <div className="studio-galaxy-empty note" role="status">
              <span>{t("还没有扫描文件夹。工作区里的项目会自动出现在星图；若要扫描更多工程，用下方按钮添加文件夹，或在「手动添加项目」里直接填目录。")}</span>
              <button type="button" className="studio-galaxy-empty-close" aria-label={t("common.close")} onClick={() => setHintOpen(false)}>×</button>
            </div>
          )}
          <button className="studio-galaxy-btn" style={{ marginTop: "var(--sp-5)" }} onClick={addFolder}>{t("+ 添加文件夹")}</button>
        </section>

        <section className="studio-galaxy-panel">
          <div className="studio-galaxy-section-heading">
            <div><h2>{t("手动添加项目")}</h2><p>{t("直接填写本机项目目录（可运行 Spring Boot / Maven / Vite 工程），保存后即出现在星图。")}</p></div>
            <span className="studio-galaxy-pill">{(draft.extraProjects ?? []).length}{t("个")}</span>
          </div>
          {(draft.extraProjects ?? []).map((p, i) => (
            <div className="studio-galaxy-folder-row" key={`${p}-${i}`}>
              <input className="studio-galaxy-input" type="text" aria-label={t("项目绝对路径")} readOnly value={p} />
              <button className="studio-galaxy-btn" data-small="true" data-tone="danger"
                onClick={() => patch("extraProjects", (draft.extraProjects ?? []).filter((_, j) => j !== i))}>{t("移除")}</button>
            </div>
          ))}
          <AddProjectPath onAdd={(path) => patch("extraProjects", [...(draft.extraProjects ?? []), path])} />
        </section>

        <section className="studio-galaxy-panel">
          <div className="studio-galaxy-section-heading">
            <div><h2>{t("星图配色")}</h2><p>{t("三套内置配色，切换后立即生效。")}</p></div>
          </div>
          <div className="studio-galaxy-palette-grid">
            {GALAXY_PALETTES.map((p) => (
              <button key={p.id} type="button" className="studio-galaxy-palette-card" data-id={p.id} data-on={palette === p.id || undefined}
                aria-pressed={palette === p.id} onClick={() => onPalette?.(p.id)}>
                <span className="studio-galaxy-palette-swatch" aria-hidden="true">
                  <i data-part="arm" /> <i data-part="orbit" /> <i data-part="nebula" />
                </span>
                <strong>{t(p.name)}</strong>
                <span>{t(p.hint)}</span>
              </button>
            ))}
          </div>
        </section>

        <section className="studio-galaxy-panel">
          <div className="studio-galaxy-section-heading">
            <div><h2>{t("工具链路径")}</h2><p>{t("JDK / Maven / Tomcat / Node 的位置，改动后保存即可生效。")}</p></div>
          </div>
          <div className="studio-galaxy-fields">
            <label className="studio-galaxy-field">
              <span>{t("Tomcat 目录")} <span className="studio-galaxy-tool-status" data-ok={tool("tomcat") === TOOL_FOUND}>{tool("tomcat")}</span></span>
              <span className="studio-galaxy-field-row"><input className="studio-galaxy-input" value={draft.tomcatHome ?? ""} placeholder="Tomcat home"
                onChange={(e) => patch("tomcatHome", e.target.value)} /><PathPickBtn onPick={() => void pickInto("tomcatHome")()} /></span>
            </label>
            <MultiPathField label={t("session.galaxy_maven_dir")} toolKey="maven"
              homes={[...new Set([...(draft.mavenHomes ?? []), ...(toolchain?.mavenHomes ?? []), ...(draft.mavenHome ? [draft.mavenHome] : [])])]}
              current={draft.mavenHome ?? ""} status={tool("maven")}
              onPick={() => host().pickFolder(draft.mavenHome ?? "")}
              onSelect={(path) => commitToolchain({ ...draft, mavenHome: path })}
              onAdd={(path) => {
                const homes = [...new Set([...(draft.mavenHomes ?? (draft.mavenHome ? [draft.mavenHome] : [])), path])];
                commitToolchain({ ...draft, mavenHomes: homes, mavenHome: path });
              }} />
            <MultiPathField label={t("session.galaxy_node_dir")} toolKey="node"
              homes={[...new Set([...(draft.nodeHomes ?? []), ...(toolchain?.nodeHomes ?? []), ...(draft.nodeHome ? [draft.nodeHome] : [])])]}
              current={draft.nodeHome ?? ""} status={tool("node")}
              onPick={() => host().pickFolder(draft.nodeHome ?? "")}
              onSelect={(path) => commitToolchain({ ...draft, nodeHome: path })}
              onAdd={(path) => {
                const homes = [...new Set([...(draft.nodeHomes ?? (draft.nodeHome ? [draft.nodeHome] : [])), path])];
                commitToolchain({ ...draft, nodeHomes: homes, nodeHome: path });
              }} />
            <label className="studio-galaxy-field"><span>{t("默认 JDK")}</span>
              <select className="studio-galaxy-select" value={draft.defaultJdk ?? ""} onChange={(e) => patch("defaultJdk", e.target.value)}>
                <option value="">{t("未指定")}</option>
                {Object.keys(draft.jdks ?? {}).map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
            </label>
          </div>
          <div className="studio-galaxy-section-head" style={{ marginTop: "var(--sp-6)" }}><h2>{t("JDK 列表")}</h2></div>
          {(Object.entries(draft.jdks ?? {})).map(([name, path]) => (
            <div className="studio-galaxy-folder-row" key={name}>
              <span className="studio-galaxy-pill">{name}</span>
              <input className="studio-galaxy-input" type="text" aria-label={t("{p0} 路径", { p0: (name) })} value={path}
                onChange={(e) => patchJdk(name, e.target.value)} />
              <PathPickBtn onPick={() => void pickJdk(name)()} />
              <span className="studio-galaxy-tool-status" data-ok={(path ?? "").trim() !== "" || !!toolchain?.jdks?.[name]}>
                {(path ?? "").trim() !== "" ? t("已找到") : toolchain?.jdks?.[name] === undefined ? t("未检测") : toolchain.jdks?.[name] ? t("已找到") : t("缺失")}
              </span>
              <button className="studio-galaxy-btn" data-small="true" data-tone="danger" onClick={() => removeJdk(name)}>{t("移除")}</button>
            </div>
          ))}
          <AddJdk onAdd={(name, path) => patch("jdks", { ...(draft.jdks ?? {}), [name]: path })} />
        </section>

        <section className="studio-galaxy-panel">
          <div className="studio-galaxy-section-heading">
            <div><h2>{t("默认参数")}</h2><p>{t("新建项目未单独配置时，从这里取默认值。")}</p></div>
          </div>
          <div className="studio-galaxy-fields">
            <label className="studio-galaxy-field"><span>{t("默认 -Xmx")}</span><input className="studio-galaxy-input" value={draft.defaultXmx ?? ""} onChange={(e) => patch("defaultXmx", e.target.value)} /></label>
            <label className="studio-galaxy-field"><span>{t("默认 -Xms")}</span><input className="studio-galaxy-input" value={draft.defaultXms ?? ""} onChange={(e) => patch("defaultXms", e.target.value)} /></label>
            <label className="studio-galaxy-field"><span>{t("默认 JVM 参数")}</span><input className="studio-galaxy-input" value={draft.defaultVmArgs ?? ""} onChange={(e) => patch("defaultVmArgs", e.target.value)} /></label>
            <label className="studio-galaxy-field"><span>{t("默认构建参数")}</span><input className="studio-galaxy-input" value={draft.defaultBuildArgs ?? ""} onChange={(e) => patch("defaultBuildArgs", e.target.value)} /></label>
            <label className="studio-galaxy-field"><span>{t("监听地址")}</span><input className="studio-galaxy-input" value={draft.host ?? ""} onChange={(e) => patch("host", e.target.value)} /></label>
            <label className="studio-galaxy-field"><span>{t("监听端口")}</span><input className="studio-galaxy-input" type="number" value={draft.port ?? ""} onChange={(e) => patch("port", e.target.value === "" ? 0 : Number(e.target.value))} /></label>
          </div>
        </section>
      </div>
    </section>
  );
}

/** One toolchain with several installations: a dropdown picks the active one,
 *  and the folder picker adds another to the list. */
function MultiPathField({ label, toolKey, homes, current, status, onPick, onSelect, onAdd }: {
  label: string;
  toolKey: "maven" | "node";
  homes: string[];
  current: string;
  status: string;
  onPick: () => Promise<string | null>;
  onSelect: (path: string) => void;
  onAdd: (path: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const add = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const chosen = await onPick();
      if (chosen) onAdd(chosen);
    } finally {
      setBusy(false);
    }
  };
  return (
    <label className="studio-galaxy-field">
      <span>{t(label)} <span className="studio-galaxy-tool-status" data-ok={status === TOOL_FOUND}>{status}</span></span>
      <span className="studio-galaxy-field-row">
        <select className="studio-galaxy-select" value={current} data-action="galaxy.toolchain" data-target={toolKey}
          onChange={(e) => onSelect(e.target.value)}>
          <option value="">{t("未指定")}</option>
          {homes.map((path) => <option key={path} value={path}>{path}</option>)}
        </select>
        <button type="button" className="studio-galaxy-btn" data-small="true" data-action="galaxy.toolchain-add" data-target={toolKey}
          disabled={busy} title={t("添加目录")} onClick={() => void add()}>{t("+ 添加")}</button>
      </span>
      {current && <small className="studio-galaxy-tool-path" title={current}>{current}</small>}
    </label>
  );
}

function PathPickBtn({ onPick }: { onPick: () => void }) {
  return <button className="studio-galaxy-btn" data-small="true" type="button" data-action="galaxy.settings.pick-folder" title={t("选择文件夹…")} onClick={onPick}>{t("选择…")}</button>;
}

function AddJdk({ onAdd }: { onAdd: (name: string, path: string) => void }) {
  const [name, setName] = useState("");
  const [path, setPath] = useState("");
  const pick = async () => {
    const chosen = await host().pickFolder(path);
    if (chosen) setPath(chosen);
  };
  return (
    <div className="studio-galaxy-row" style={{ marginTop: "var(--sp-4)" }}>
      <input className="studio-galaxy-input" aria-label={t("新 JDK 名称")} placeholder={t("JDK 名称，如 17")} value={name} onChange={(e) => setName(e.target.value)} />
      <input className="studio-galaxy-input" aria-label={t("新 JDK 路径")} placeholder="/path/to/jdk" value={path} onChange={(e) => setPath(e.target.value)} />
      <PathPickBtn onPick={() => void pick()} />
      <button className="studio-galaxy-btn" data-small="true" disabled={!name.trim() || !path.trim()}
        onClick={() => { onAdd(name.trim(), path.trim()); setName(""); setPath(""); }}>{t("+ 添加 JDK")}</button>
    </div>
  );
}

function AddProjectPath({ onAdd }: { onAdd: (path: string) => void }) {
  const [path, setPath] = useState("");
  const pick = async () => {
    const chosen = await host().pickFolder("");
    if (chosen) onAdd(chosen);
  };
  return (
    <div className="studio-galaxy-row" style={{ marginTop: "var(--sp-4)" }}>
      <button className="studio-galaxy-btn" data-small="true" type="button" onClick={() => void pick()}>{t("选择文件夹…")}</button>
      <input className="studio-galaxy-input" aria-label={t("新项目路径")} placeholder={t("或粘贴绝对路径")}
        value={path} onChange={(e) => setPath(e.target.value)} />
      <button className="studio-galaxy-btn" data-small="true" disabled={!path.trim()}
        onClick={() => { onAdd(path.trim()); setPath(""); }}>{t("+ 添加项目")}</button>
    </div>
  );
}
