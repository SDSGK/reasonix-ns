---
owner: @esengine
backup: @SivanCola
status: active
reviewed: 2026-12-18
---

# 运行配置 Schema 设计（A1）

> project-console 能力融合进 Reasonix Studio 的配置模型设计。
> 本文件是设计产物；实施代码见后续 A2/A3。project-console 是被"对照抄"的
> 上游项目，本仓库不修改它，只定义 Studio 自己的等价配置。

## 1. 落点决策：存 Studio state，不进 reasonix.toml

**结论**：运行配置（扫描目录、工具链路径、每项目运行参数、运行状态）存放在
Reasonix 的**用户状态根**下的新子目录 `<user state>/reasonix/console/`，不写入
`reasonix.toml`（无论用户全局还是项目级）。

**依据**：

- `internal/contract/config/paths.go` 中 `MemoryUserDir()` / `userSupportDir()`
  返回 `<user state>/reasonix`，是用户级持久数据的既有落点（`stats/`、
  `projects/<slug>/sessions/`、全局 `REASONIX.md` 均在此），应用升级时不替换。
- `reasonix.toml` 是项目级可覆盖配置，`load_project.go` 明确"用户全局项不可被
  项目覆盖"。扫描目录 / JDK 路径 / 端口这类**每台机器都不同**的数据放进它，
  语义错误且会随仓库分发，违背 project-console 原本"配置在应用数据目录"的设计。
- 用户状态根通过既有 `config.MemoryUserDir()` 获取；若为空（无法解析用户目录）
  则禁用本模块并给出清晰错误，与 `StatsDir()` 的处理一致。

**目录布局**（位于 `<user state>/reasonix/console/`）：

| 文件 | 内容 | 对应上游 |
| --- | --- | --- |
| `settings.json` | 全局运行设置（扫描目录、工具链、默认参数） | `config/settings.json` |
| `projects.json` | 每项目的运行配置覆盖（端口/JDK/参数/启用） | `config/projects.json` |
| `usage.json` | 使用次数与活跃度 | `config/usage.json` |
| `change-log.jsonl` | 配置变更审计 | `config/change-log.jsonl` |
| `runtime/<project-id>/` | 日志、pid、build-status 等运行态 | `runtime/<项目>/` |
| `runtime/jobs.json` | 异步任务账本 | `runtime/jobs.json` |

JSON 而非 TOML：与上游结构一致，便于"对照抄"和后续同步；这类文件不给人手编辑，
通过 Studio 设置页维护。

## 2. 与 workspace 的字段映射

两套"项目"概念并存，星云页**分组显示**，不做强行合并：

| 概念 | Reasonix workspace | console project |
| --- | --- | --- |
| 定义 | 会话分组用的本地文件夹根 | 扫描出的 Java/Vite 工程 |
| 数据源 | `GET /tree` / `/tree/workspaces` | `console/settings.json` 的 folders 扫描 + extraProjects |
| 身份 | 绝对路径（slug 化） | `<folderId>/<相对路径>`，ASCII |
| 配置 | `root/reasonix.toml` | `console/projects.json` 的覆盖项 |

映射规则：

- console project 的 `dir`（绝对路径）若命中某个 workspace root（相等或在
  workspace 根之下取最近的那个），设置 `workspaceRoot` 字段指向该 root，前端据此
  把"打开会话"动作导向该 workspace。**不复制** workspace 的其他字段。
- workspace 不会被自动变成 console project：用户可在设置页把某个 workspace 加入
  `folders`（扫描目录）或 `extraProjects`，才进入星云图。
- "环境继承"：console 的运行环境初值来自
  - 本机工具链探测（Reasonix `GET /environment` 的 tools/extra_paths）填充
    `nodeHome` / `jdks` 的候选；
  - 命中 workspace 时读取该 workspace 的 `reasonix.toml` + `.env` 中 Mogic 变量
    作为提示（不把 .env 注入进程环境，沿用 Reasonix 既有安全约定）；
  - 用户可在设置页手动覆盖全部字段。

## 3. 配置结构体（Go，A2 实现）

```go
// Settings 是全局运行设置，对应 settings.json。
type Settings struct {
    Host              string            `json:"host"`                // 监听地址，默认 127.0.0.1
    Port              int               `json:"port"`                // 本模块服务端口，默认 0 = 复用内核
    TomcatBindAddress string            `json:"tomcatBindAddress"`   // Tomcat Connector 绑定地址
    Folders           []Folder          `json:"folders"`             // 扫描目录
    ExtraProjects     []string          `json:"extraProjects"`       // 手动添加的项目绝对路径
    TomcatHome        string            `json:"tomcatHome"`
    MavenHome         string            `json:"mavenHome"`
    NodeHome          string            `json:"nodeHome"`
    JDKs              map[string]string `json:"jdks"`                // 名称 → JAVA_HOME
    DefaultJDK        string            `json:"defaultJdk"`
    DefaultVMArgs     string            `json:"defaultVmArgs"`
    DefaultXmx        string            `json:"defaultXmx"`
    DefaultXms        string            `json:"defaultXms"`
    DefaultBuildArgs  string            `json:"defaultBuildArgs"`
    StartWaitMs       int               `json:"startWaitMs"`
    StopTimeoutMs     int               `json:"stopTimeoutMs"`
}

type Folder struct {
    ID      string `json:"id"`      // 稳定标识，项目 id 前缀，只含 ASCII
    Name    string `json:"name"`
    Path    string `json:"path"`
    Enabled bool   `json:"enabled"`
}

// ProjectConfig 是每项目覆盖项，对应 projects.json 的值。
type ProjectConfig struct {
    Enabled       bool     `json:"enabled"`
    Hidden        bool     `json:"hidden"`
    StaticSync    bool     `json:"staticSync"`
    Mode          string   `json:"mode,omitempty"`          // tomcat|boot|web|webroot|""
    Port          *int     `json:"port,omitempty"`
    ShutdownPort  *int     `json:"shutdownPort,omitempty"`
    ContextPath   string   `json:"contextPath,omitempty"`
    VMArgs        string   `json:"vmArgs,omitempty"`
    ProgramArgs   string   `json:"programArgs,omitempty"`
    BuildArgs     string   `json:"buildArgs,omitempty"`
    BuildScript   string   `json:"buildScript,omitempty"`
    Xmx           string   `json:"xmx,omitempty"`
    Xms           string   `json:"xms,omitempty"`
    JDK           string   `json:"jdk,omitempty"`
    LogDirs       []string `json:"logDirs,omitempty"`
    Notes         string   `json:"notes,omitempty"`
    WorkspaceRoot string   `json:"workspaceRoot,omitempty"` // 关联的 Reasonix workspace 绝对路径
}
```

**默认值**（沿用上游）：

- host `127.0.0.1`、port `0`、tomcatBindAddress `127.0.0.1`；
- defaultJdk `jdk8`、defaultVmArgs `-Dfile.encoding=UTF-8`；
- defaultXmx / defaultXms `512m`；
- defaultBuildArgs `clean package -DskipTests`；
- startWaitMs `90000`、stopTimeoutMs `20000`；
- folders / jdks / extraProjects 为空（跨平台一致，由设置页或探测填充）。

## 4. 校验规则（A2 实现）

- folder.id / project id：`^[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*$`，且是合法的
  runtime 目录名（用 `config.BoundFilenameComponent` 约束长度）。
- port / shutdownPort：1–65535；contextPath 以 `/` 开头或为空；参数类字段禁止换行。
- xmx / xms：`^\d+[kmgKMG]$`；logDirs 必须是绝对路径。
- 保存采用 `.tmp` → rename 原子替换；变更追加 `change-log.jsonl`。

## 5. 安全与隔离

- 配置文件权限 0600，目录 0700（内含路径、端口等本机信息）。
- 不把 `.env` 内容写入任何 console 配置；只读取 WorkspaceRoot 下的变量**名**作为提示。
- 监听地址默认仅 loopback；对外暴露由 Reasonix DeviceShare 统一负责（见模块 D）。
