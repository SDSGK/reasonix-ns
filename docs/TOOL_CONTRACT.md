---
owner: @esengine
backup: @SivanCola
status: active
reviewed: 2026-12-08
---

# Tool Contract

This document records the contract for Reasonix's compile-time built-in tools: what each one is, and how it is called. It is generated from the same canonical schema path used by the runtime registry.

The provider schema carries only part of this list. The tools it does not carry are reached through `use_capability`, whose description indexes them by id — the section below says which is which.

`present_files` declares up to four existing files in the workspace or authorized folders.
Its versioned result remains in the canonical tool history; live and restored cards use
the host-confirmed capability identity and the complete result, even when model context
is shortened.

Opening a card reads the current source file, not an immutable snapshot.
It does not certify task completion and is not admitted by the Observe posture.

`present_files` 每次声明最多四个工作区或已授权目录中的现有文件。有版本的结果保存在原始工具历史中；
实时与恢复后的卡片使用宿主确认的能力身份和完整结果，不依赖模型上下文是否被压缩。
点击卡片读取源文件当前内容，不保存版本快照，不构成任务完成证明，也不进入 Observe 模式。

This tool is enabled by default. User-only `tools.present_files = false` disables
it on session open, removing it from the registry and provider request. Existing
explicit choices are preserved. The unconditional builtin budget remains 7,185
tokens; the conditional presenter schema is additional when enabled.

Boot effect tests
verify absence while off, the exact enabled schema, denied reads, direct and
capability-proxy calls, and stable schemas within a turn. Viewers remain available.

该工具默认开启；用户配置 `tools.present_files = false` 在打开会话时禁用，
使其不进入注册表或模型请求。已有的显式选择会保留。
无条件内置工具预算保持 7,185 tokens；启用时另外加入文件交付工具定义。
Boot 效果测试覆盖关闭时缺席、启用时精确的 schema、读取拒绝、直接调用、能力代理及轮内稳定性。
文件预览不受此开关影响。

| Tool | Read-only | Description |
| --- | --- | --- |
| `automation_manage` | false | Manage the user's scheduled automation tasks (unattended Studio runs). op=list lists tasks with their ids and settings; op=create adds a task from name, prompt (what to do and how to know it is done), repeat once\|hourly\|daily\|weekly (default daily), time HH:MM local (default 09:00; for once, the next occurrence), optional scope workspace path (default the automations folder), permission yolo\|ask (default yolo) and unattended default-first\|stop (default default-first); op=toggle pauses (enabled=false) or resumes (true) a task by id; op=delete removes a task by id and keeps its history. Tasks run only inside their scope and stop on high-risk decisions; ask the user when a required detail is unclear. |
| `bash` | false | Execute a command in the shell and return combined stdout/stderr. Use for builds, tests, git, package managers, etc. To read or modify a file use read_file / edit_file / write_file — never Get-Content, cat, sed, head/tail or a shell redirect. read_file returns up to 2000 lines per call, each prefixed with its line number, and those numbers are what edit_file targets; paging a file through the shell instead costs one round trip per chunk and yields no line anchors. To search, call tool:grep (contents) or tool:glob (names) through use_capability — not grep, rg or find in the shell; the built-ins honor .gitignore and cap their output. A pipeline over another command's output (git log \| grep) is the exception. Three shapes are refused before the command runs. An inline interpreter (python3 -c, node -e, awk '{...}') must come last: anything after it takes over the exit status, so the host cannot tell whether it failed — put the program in a file and run the file when it needs more than one statement. A check (a test, a lint) may not share a command with a step that writes state, nor be followed by ';' or a pipe that hides whether it passed: chain it with '&&', or run the writing step and the check as two calls. rm -rf wants a literal path, and any cd before it must be literal too: make them separate calls. |
| `bash_output` | true | Read new output from a background job started with bash(run_in_background=true). Returns the output produced since the last bash_output call for that job, plus its status (running/done/failed/killed). Does not block. Omit job_id to list the jobs still running, with their kind, label and elapsed time. |
| `browser_act` | false | Operate a page with real input. Ordered steps stop at the first failure; target by ref, or screenshot x/y. Returns results, page errors and changes. fill replaces, type inserts; press takes keys like Enter or Control+a; select sets a <select>; scroll takes delta_y or delta_x; drag ends at to_ref or to_x/to_y; upload gives a file input workspace files; dialog answers prompts; eval executes arbitrary page JavaScript from script and awaits promises; resize sets the viewport to width×height; back, forward and reload move this tab. |
| `browser_open` | false | Load a page and return its snapshot, one element per line with [eN] refs. url: http(s), about:blank or a workspace file; no url switches to tab; close closes. The user sees tabs: web_fetch reads static text, close tabs when done. |
| `browser_read` | true | Read a browser page: snapshot (default; page with offset/limit, or ref for one subtree), find (lines carrying text, with their refs), screenshot (browser_act x/y use its pixels, and the person is shown it too), logs (errors since you last read them), network (what it requested and what came back; text narrows by URL), tabs. |
| `code_index` | true | Lightweight built-in code symbol index. Prefer lsp_* for language semantics and installed code graph MCP tools for call graph, impact, and architecture relationships; use this as the local fallback for file outlines and symbol definition candidates, then verify with read_file or grep. |
| `complete_step` | true | Mark ONE step of an approved plan as done. Call it as you finish each step. The host advances the list for you: it marks this step completed and moves the next to in_progress, so a todo_write that marks such an item completed on its own is REJECTED. Sign off one step per tool-call ROUND, not one per call: the sign-off promotes the next item, and a second sign-off sent beside it signs against the list as it stood before. |
| `compress` | true | Compress a selected part of the current model-visible conversation without deleting visible history. Use only when the user explicitly asks for context compression. Choose `before` to summarize everything before the uniquely matched user turn while keeping that turn and later context, or `after` to summarize from that turn through the last completed turn while keeping the active turn. The anchor must be an exact, unique excerpt from a real user message; use a longer excerpt if the tool reports multiple matches. |
| `computer_act` | false | Operate an approved application through CUA Driver. launch must be one separate step using an exact installed identity from computer_read what=apps; no window selector or extra arguments. Select window when the app has multiple windows. Use refs from its latest snapshot or coordinates from its latest screenshot. Background clicks, set_value, type/paste, key and scroll never silently escalate. pointer_click explicitly takes foreground control and requires separate approval. wait is bounded. Inspect fresh state after an unverified effect; never assume an action landed. Returns a snapshot afterwards except launch, which returns the verified running identity for a separately approved read. |
| `computer_read` | false | See an approved application listed by what=apps. Installed entries without a targetable window provide an exact launch identity for a separate computer_act launch step. Select window by id when it has multiple windows. snapshot returns session-bound element refs in brackets for computer_act. screenshot captures that exact window; computer_act x/y use pixels of this latest displayed image. Old tokens and captures expire on refresh or reconnect. |
| `context_budget` | true | Report how much context room is left before this conversation is automatically compacted. Nothing reports it unprompted: check it at the start of a long task, before a large change, and before output you may not finish reading (a broad search, a large file, a long build log), so you can narrow the command. `tokens_remaining` counts down to the compaction trigger, not the physical window. |
| `delete_range` | false | Delete a contiguous text range from a file using exact start/end text anchors. Each anchor must match exactly one line. Returns unified diff on success. Use for large deletions — smaller changes should use edit_file. |
| `delete_symbol` | false | Delete a named symbol (function, method, type, interface, const, var) from a Go source file by AST, not by text. Go only, and a file that does not parse is refused; for another language use delete_range with manual anchors. A name matching several symbols is refused until kind or parent narrows it, and a symbol declared together with siblings is refused rather than taking them along. |
| `edit_file` | false | Replace one exact string in a file. old_string must match exactly once: no match or several matches fail, so include the surrounding lines to disambiguate (a whitespace-only difference may still match, and the result says so). For several changes in one file use multi_edit; to rewrite a file wholesale use write_file. |
| `glob` | true | Find files by name pattern ("*.go", "internal/*/*.go", "**/*.test.ts"); supports * ? [] and **. A plain filename with no directory is searched at every depth. Skips vendor and cache directories (.git, node_modules, vendor, .venv, __pycache__), but not .gitignore — use grep to search file contents. Returns at most 1000 paths, and a partial result if the walk times out. |
| `grep` | true | Search for a regular expression in a file, or recursively under a directory (skips hidden files and files matched by .gitignore). Returns matching lines as path:line:text, capped at 200 matches. Ignored paths are searched only when nothing else matched; such matches say so, so an empty answer means absent rather than filtered. |
| `import_web_image` | false | Save an image found on a web page into the workspace. url is the page, image_url the image on it — the page must actually carry that image, or the import is refused. path is where the file lands (its extension must match the real format), alt is the text shown in place of the picture. Accepts PNG, JPEG, GIF and WebP, and returns the image {path, alt, source}. |
| `kill_shell` | false | Terminate a running background job started with bash(run_in_background=true). A no-op if the job has already finished or the id is unknown. Read what it produced with bash_output first if you want it — killing stops the job but leaves the output so far readable, and a job you only want to wait for is what wait is for. |
| `ls` | true | List a directory's entries; path defaults to the current directory. A directory is shown with a trailing slash, a file with its size in bytes. recursive=true lists every nested file depth-first and skips .git and node_modules. Use it to see what is there, not to read the files — read_file for that. |
| `move_file` | false | Move or rename a file from source_path to destination_path. Creates the destination parent directory as needed. Use instead of shell mv, Move-Item, or ren for file moves so workspace confinement and file-edit permissions apply. |
| `multi_edit` | false | Apply a list of edits to a single file atomically: each edit runs against the result of the previous one, all in memory; the file is rewritten only if every edit succeeds. Cheaper and safer than chaining edit_file calls — a failure in step 3 leaves the file untouched instead of half-edited. |
| `notebook_edit` | false | Edit one cell of a Jupyter notebook (.ipynb). Target a cell by 0-based cell_number (or cell_id). edit_mode: "replace" (default) swaps the cell's source; "insert" adds a new cell after cell_number (use -1 to prepend at the top), taking cell_type and new_source; "delete" removes the cell. cell_type is "code" or "markdown" (required for insert). Editing a code cell clears its outputs. Prefer this over edit_file for notebooks — it keeps the JSON valid. |
| `quick_command_manage` | false | Manage the user's saved workbench quick commands (the 快捷指令 module in the right workbench) for this workspace: named, ordered shell steps the user replays in a terminal. op=list shows their ids, names and steps; op=create adds one from name and steps; op=update changes name or steps by id; op=delete removes one by id. Steps take command plus optional waitPort (marks a dev-server step done), timeoutMs (default 8000) and onTimeout next\|stop (default stop). Only edits the saved definitions and never runs them: use the galaxy tool to launch projects or let the user press Start. Ask the user when a name or step is unclear. |
| `read_file` | true | Read a text file with optional line offset/limit. Output prefixes each line with its 1-based number (e.g. `   42→...`) so subsequent edit_file calls can target exact lines. Use `offset` and `limit` to page through large files; the tool reports total length and pagination hints in a trailer. |
| `read_video` | true | Look at a video: path for a local file, or url for a public https address (not both). mode=auto uses the model's own video support when it has one and falls back to ffmpeg frames, mode=frames always samples stills, mode=native requires a model that takes video. frames (default 8, max 12), start and end pick the seconds sampled. Audio and motion are not seen, and frames need ffmpeg and ffprobe on PATH. |
| `recall` | true | Bring folded conversation back: read the #n positions listed under "Folded work index" in a compaction summary, or search the whole folded region by query when no index line names what you need. Prefer re-reading a file over recalling it — a current copy beats a folded one. One budget per compaction covers both, and a request past it is refused whole, not truncated. |
| `render_chart` | true | Show the user a chart inline. spec_version is 1. A mark's type is bar, line or pie; stacked and donut are flags on it, and a pie mark ignores them. Columns are typed number, string or date, and rows hold only those values — no URLs, markup or colours. Returns a chart_id and a text summary, not the rows. |
| `todo_write` | true | Record and update a structured task list for the current work. Send the COMPLETE list every call — it replaces the previous one. Use it to plan multi-step work and show progress: keep exactly one item in_progress at a time, and flip an item to completed the moment it's done (don't batch completions). Skip it for trivial single-step tasks. The list is two-level: a `level` 0 item is a PHASE (a milestone) and the `level` 1 items after it are its concrete sub-steps. COPY `step_id` VERBATIM for every item that already has one: it is how a completion stays attached to its step when you retitle it, insert a step above it, or reorder the list. Give a new item a fresh unique id (e.g. "plan_step_07"); never reuse or renumber an existing one. |
| `update_goal` | true | Report this turn's disposition for the active goal. Call it at the end of every goal turn instead of using prose markers: `continue` (work is ongoing — give a concrete next_action), `complete` (the request is fully done, output format and constraints satisfied, and verification was attempted or reported unavailable), or `blocked` (only the user can unblock: missing user-only information, an irreversible/externally visible operation, or changed scope). The host validates your claim against Delivery acceptance criteria and decides whether to continue automatically. |
| `wait` | true | Block until background jobs finish, then return each job's status and final output/answer. Use to collect the result of a bash(run_in_background=true) before continuing. Omit job_ids to wait for every running job. |
| `web_fetch` | true | Read an http(s) URL as text: HTML is reduced to readable text plus image candidates for import_web_image, and JSON or plain text comes back as it is. Give an absolute http(s) URL; a host resolving to a private or link-local address is refused. A non-2xx response still returns its body with the status line. Use it for a document or an API; use browser_open when the page needs a real browser to run. |
| `write_file` | false | Write a file's whole content, creating parent directories as needed. Keeps the file's existing encoding (GBK/UTF-16/BOM), and writing the content it already holds is a no-op. Refuses to overwrite a file you have not read whole — read it first, or use edit_file for a targeted change. Prefer edit_file for one change and multi_edit for several in one file. |

## Schema Snapshot

The exact canonical schemas are intentionally tested in code rather than copied by hand here. Run:

```bash
go test ./internal/contract/tool -run TestBuiltinToolContractDocumentation
```

The test checks that every registered built-in tool has a documented name, read-only flag, description row, and canonical schema generated by `tool.BuiltinContractEntries`.

## Default Full Boot Surface

In a default full-token boot, the provider sees the built-in tools above plus the
host-control tools. Everything else — the session, memory, skill, sub-agent,
LSP, install and slash-command tools — is reached through `use_capability`,
whose description indexes them by id.

Single-model Balanced uses this exact executor tool surface.

Balanced with a distinct Planner and every Delivery session additionally expose one stable proxy, `use_capability`, so optional MCP servers (including `auto_start=false`) can be inspected and called without changing provider-visible schemas mid-session.

Delivery also adds a stable execution contract enforced by the host:

- State-changing and verification commands need acceptance criteria.
- Changed work cannot finalize without post-change review, verification, and an evidence-backed `complete_step` sign-off.
- Skill/MCP `require`/`prefer` routes are gated with host-proven evidence (including read-only answers — ordinary reads never skip a required capability).
- Medium/high-risk mutations force structured `review` / `security_review` results via the review-only `review_report` tool, whose `reviewed_paths` must be backed by host-observed read/diff receipts.

The two-model Planner and all sub-agents also use `use_capability` (and never direct `mcp__*` schemas).

Planner and ordinary writer-capable sub-agents may call installed or project-configured MCP without `readOnlyHint`; Planner leaves `destructiveHint` tools for the Executor, while ordinary sub-agents use the trusted MCP path (live authorization plus explicit deny only).

Writer/destructive calls are still serialized and recorded as mutations for evidence, workspace leases, and Delivery guards. Strict read-only sub-agents share the same proxy schema and Host connections but still require `readOnlyHint` and non-destructive at execution time.

Balanced dual-model attaches independent proxy frontends to both Planner and Executor so a capability discovered during planning remains directly callable after handoff; their ledgers/audits are isolated while Host connections are shared. Economy remains single-model without an independent Planner.

`use_capability` resolution is side-effect free:

- `action=list` returns sorted configured MCP servers without starting them.
- `action=call` on a not-yet-connected server resolves to a deferred target, and Plan re-checks only an explicit phase opt-out on the real target.
- The server process starts only after the permission gate and PreToolUse hooks approve the call.

On-demand children share the session lifetime (they outlive the starting call and exit with the session); `action=inspect` lists live tools for connected servers and cached schemas otherwise, never starting a process.

First discovery of a server with no schema cache goes through `action=call` on the `mcp-server:` id itself.

It resolves to a gated connect (permission name = the server's dedicated `mcp_connect__<server>` identity, so an exact rule such as `deny = ["mcp_connect__github"]` blocks process startup) that connects after approval and returns the live tool directory.

MCP tool rules remain exact; `mcp__github__*` is not a tool-name glob. Installing an MCP authorizes the Planner to use its non-destructive tools; third-party servers that omit `destructiveHint` are treated as user-install trust.

Before every connect or `tools/call`, the frontend re-checks the current runtime enablement, authorization, and exact Host connection identity; another project/tab's same-name shared client is rejected without process, network, or tool dispatch.

The fixed proxy's provider-visible name, description, schema, and ordering do
not change when MCP inventory changes. Balanced Executor deliberately retains
its direct `mcp__*` tools, so its overall provider prefix may still change when
those direct tools are installed, connected, or refreshed.

```text
ask, await_user, docs, explore, forget, history, install_skill, install_source, list_sessions, locate, lsp_definition, lsp_diagnostics, lsp_hover, lsp_references, memory, read_only_skill, read_session, read_skill, remember, research, review, run_skill, security_review, slash_command, spawn_agents.
```

`spawn_agents` starts every task in the background and returns at once with a
reference per task, so a batch of answers never has to fit in one result.

`read_subagent_result` pages through one referenced final answer by UTF-8 byte offset, so long parallel research remains lossless without injecting every report into the parent context at once.

A `Subagent reference` names one persisted child and is restricted to the current conversation lineage and workspace.

`use_capability` (`action` = `list` | `inspect` | `call` | `decline`) is on the provider-visible surface for every execution setting (`balanced` | `delivery`).

Optional tools stay registered for host dispatch but are not expanded into the top-level provider schema; the model reaches them through `use_capability` without cache-breaking schema churn.

`internal/assembly/boot.TestBootToolContractMatchesProviderVisibleSurface` verifies the
actual boot registry contract against the provider request, including read-only
flags and canonical schemas.

## Unified Boot Surface (all execution settings)

Every execution setting starts with the same lean provider-visible core: direct
coding tools, background-shell lifecycle tools, and the stable capability proxy:

`bash`, `bash_output`, `edit_file`, `kill_shell`, `read_file`, `wait`,
`write_file`, `compress`, `recall` and `context_budget` (when registered), and
`use_capability`.

The host-control tools ride the same surface at every setting: `todo_write` and `complete_step` for the task list, and `ask` and `await_user` for the turns that end on the model's terms.

`setting` finds the user's settings and asks the user to confirm a change. A refusal that a setting would lift ends with `(fix: setting ...)`.

Session messaging and cross-project dispatch are enabled by default. Their direct
tools are `list_peers`, `send_peer_message`, `dispatch_to_project` and `open_projects`.
User-only `peers.enabled = false` removes all four; `peers.dispatch = false` removes
the last two. Explicit opt-outs are preserved.

These four schemas enlarge the default provider prefix and cause one cold prefix
on upgrade. They stay stable within each turn; changing the switches takes effect
between turns. The golden boot contract records the enabled default surface.

会话间消息与跨项目派发默认开启，四个工具直接提供给模型。用户配置中的
`peers.enabled = false` 撤回全部四个工具，`peers.dispatch = false` 仅撤回派发和打开项目工具。
显式关闭的配置会保留；升级后新增的工具定义会使前缀缓存重新建立一次，轮内工具定义保持不变。

Optional tools (`glob`, `grep`, `ls`, `web_fetch`, MCP, skills, docs, session history, memory mutation, workflow, and so on) remain in the host registry for dispatch. The model lists, inspects, calls, or declines them via `use_capability` without changing the provider tool list.

The sub-agent entry points are the exception: `spawn_agents` and
`read_subagent_result` ride the provider surface directly.

A model that reaches them only through the proxy has to learn their shape
before it can use them, and a parallel plan that opens by guessing the shape
spends the round trip it was meant to save.

A session without a delegation runner registers neither, so the surface
never names a tool the session cannot call.

The two schemas enlarge the default provider prefix and cause one cold
prefix on upgrade; the golden boot contract records them.

子代理入口是例外：`spawn_agents` 与 `read_subagent_result` 直接出现在模型的工具面上。

只能经代理到达的模型必须先弄清它们的形状才能使用，而以猜形状开头的并行计划，
恰好花掉了它本该省下的那一轮。

没有委派运行时的会话两者都不注册，工具面因此不会
列出这个会话调不动的工具。

两个 schema 会让默认前缀变大，升级后前缀缓存重建一次。

Execution settings change host planning / verification / review policy, not which tools appear on the provider-visible surface. The retired `connect_tool_source` path is no longer registered.

## Result Channels: model-visible text vs user-visible cards

A tool's `Execute` returns one provider-visible string. It is the only channel
the model ever sees, it enters the canonical tool history verbatim, and
provider serialization must never inject UI-only data into it. Anything meant
for the human — preview cards, charts, diff rails, file-delivery cards — rides
a separate host-rendered channel derived from the versioned result, is not
serialized into the model context, and survives session restore through
host-confirmed capability identities rather than through model-visible text.

This split is deliberate: the model receives exactly the bytes it needs to
continue work, while the UI gets free-form structure for display. The same
principle is formalized elsewhere as separate `content` and `ui` result
channels. Concrete instances of this contract:

- `render_chart` returns a `chart_id` plus a text summary to the model; the
  rows themselves are never sent to the model and render only as a card.
- `present_files` returns a versioned result that stays in the canonical
  history; live and restored cards render from the host-confirmed capability
  identity, so compaction never changes what the user can open.
- `import_web_image` returns `{path, alt, source}` for `render_surface`
  instead of embedding image data in provider-visible text.
- Writer tools return unified diffs as model-visible text; the transcript
  renders them through the colourised diff rail configured by
  `[cli] diff_formatter`, which never changes the bytes the model saw.

Contract rules for new tools:

1. If a result has a human-only projection, return the model-visible summary
   plus a stable reference (id/path), and let the host render the rest.
2. Never smuggle UI payloads (base64 images, full row dumps, markup) into the
   provider-visible string; they burn context budget and break the schema
   budget tests.
3. Card data must be reconstructible from the versioned result or workspace
   state after session restore; a card that cannot survive restore must
   degrade to text in the canonical history.
4. The separation is protected by the schema budget tests
   (`internal/tools/builtin/schema_budget_test.go`) and the boot contract
   test (`internal/assembly/boot.TestBootToolContractMatchesProviderVisibleSurface`).

## 结果通道：模型可见文本与用户可见卡片

工具的 `Execute` 只返回一个 provider 可见字符串：这是模型唯一能看到的通道，
它按原文进入规范工具历史；provider 序列化绝不向其中注入仅 UI 使用的数据。
所有面向人的内容——预览卡片、图表、diff 轨、文件交付卡片——走宿主渲染的
独立通道，从版本化结果派生，不序列化进模型上下文，并依赖宿主确认的能力
身份（而非模型可见文本）在会话恢复后仍然可用。

这一分离是有意为之：模型只拿到继续工作所需的字节，界面获得自由的结构化
渲染。同样的原则在别的框架里被形式化为分离的 `content` / `ui` 结果通道。
本契约的具体实例：

- `render_chart` 给模型 `chart_id` 和文本摘要；数据行从不进模型，只渲染成卡片。
- `present_files` 的版本化结果保存在规范历史中；实时与恢复后的卡片由宿主
  确认的能力身份渲染，压缩不改变用户能打开的内容。
- `import_web_image` 返回 `{path, alt, source}` 供 `render_surface` 使用，
  而不是把图片数据嵌进模型可见文本。
- 写入类工具把 unified diff 作为模型可见文本返回；转录界面按
  `[cli] diff_formatter` 配置的着色 diff 轨渲染，不改变模型看到的字节。

新工具的契约规则：

1. 结果存在仅人类可读的投影时，返回模型可见摘要加稳定引用（id/path），
   其余交由宿主渲染。
2. 绝不把 UI 载荷（base64 图片、整表数据、标记文本）塞进模型可见字符串；
   那会烧上下文预算并破坏 schema 预算测试。
3. 卡片数据必须能在会话恢复后从版本化结果或工作区状态重建；无法恢复的
   卡片必须在规范历史中降级为文本。
4. 该分离由 schema 预算测试（`internal/tools/builtin/schema_budget_test.go`）
   与 boot 契约测试
   （`internal/assembly/boot.TestBootToolContractMatchesProviderVisibleSurface`）
   保护。
