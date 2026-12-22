import { t } from "../../i18n";
import { useEffect, useState } from "react";
import { host } from "../../port/host";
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
  nodeHome?: string;
  jdks?: Record<string, string>;
  defaultJdk?: string;
  defaultVmArgs?: string;
  defaultXmx?: string;
  defaultXms?: string;
  defaultBuildArgs?: string;
}
export interface GalaxyToolchain {
  tomcat?: boolean;
  maven?: boolean;
  node?: boolean;
  jdks?: Record<string, boolean>;
}
export interface GalaxySettingsProps {
  settings: GalaxySettingsView;
  toolchain?: GalaxyToolchain;
  onSave: (settings: GalaxySettingsView) => void;
  /** Optional live folder preview; E wires this to the console port. */
  onPreviewFolder?: (path: string) => void;
}

const newFolder = (): GalaxyFolder => ({ id: "", name: "", path: "", enabled: true });

export function GalaxySettings({ settings, toolchain, onSave, onPreviewFolder }: GalaxySettingsProps) {
  const [draft, setDraft] = useState<GalaxySettingsView>(settings);
  useEffect(() => setDraft(settings), [settings]);

  const patch = (key: keyof GalaxySettingsView, value: unknown) => setDraft((d) => ({ ...d, [key]: value }));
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

  const tool = (key: keyof GalaxyToolchain): string =>
    toolchain?.[key] === undefined ? "未检测" : toolchain[key] ? "已找到" : "缺失";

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
          {(draft.folders ?? []).length === 0 && (
            <div className="studio-galaxy-empty">
              {t("还没有扫描文件夹。工作区里的项目会自动出现在星图；若要扫描更多工程，用下方按钮添加文件夹，或在「手动添加项目」里直接填目录。")}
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
            <div><h2>{t("工具链路径")}</h2><p>{t("JDK / Maven / Tomcat / Node 的位置，改动后保存即可生效。")}</p></div>
          </div>
          <div className="studio-galaxy-fields">
            <label className="studio-galaxy-field">
              <span>{t("Tomcat 目录")} <span className="studio-galaxy-tool-status" data-ok={toolchain?.tomcat === true}>{tool("tomcat")}</span></span>
              <span className="studio-galaxy-field-row"><input className="studio-galaxy-input" value={draft.tomcatHome ?? ""} placeholder="Tomcat home"
                onChange={(e) => patch("tomcatHome", e.target.value)} /><PathPickBtn onPick={() => void pickInto("tomcatHome")()} /></span>
            </label>
            <label className="studio-galaxy-field">
              <span>{t("Maven 目录")} <span className="studio-galaxy-tool-status" data-ok={toolchain?.maven === true}>{tool("maven")}</span></span>
              <span className="studio-galaxy-field-row"><input className="studio-galaxy-input" value={draft.mavenHome ?? ""} placeholder="Maven home"
                onChange={(e) => patch("mavenHome", e.target.value)} /><PathPickBtn onPick={() => void pickInto("mavenHome")()} /></span>
            </label>
            <label className="studio-galaxy-field">
              <span>{t("Node 目录")} <span className="studio-galaxy-tool-status" data-ok={toolchain?.node === true}>{tool("node")}</span></span>
              <span className="studio-galaxy-field-row"><input className="studio-galaxy-input" value={draft.nodeHome ?? ""} placeholder="Node home"
                onChange={(e) => patch("nodeHome", e.target.value)} /><PathPickBtn onPick={() => void pickInto("nodeHome")()} /></span>
            </label>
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
              <span className="studio-galaxy-tool-status" data-ok={toolchain?.jdks?.[name] === true}>{toolchain?.jdks?.[name] === undefined ? t("未检测") : toolchain.jdks?.[name] ? t("已找到") : t("缺失")}</span>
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
