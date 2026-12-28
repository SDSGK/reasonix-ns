import { t } from "../../i18n";
import "./galaxy-pages.css";

export interface ManualStats {
  projects?: number;
  groups?: number;
  running?: number;
  totalUses?: number;
  satellites?: number;
  conflicts?: number;
}

export interface ManualPageProps {
  stats?: ManualStats;
  /** E wires this to the galaxy settings page. */
  onOpenSettings?: () => void;
}

const LEVELS = [
  { name: "星际尘埃", min: 0 }, { name: "矮星系", min: 20 }, { name: "旋涡星系", min: 80 },
  { name: "棒旋星系", min: 250 }, { name: "巨旋涡星系", min: 800 },
  { name: "巨椭圆星系", min: 2400 }, { name: "超巨星系", min: 6000 },
];
const KEYS: { keys: string[]; text: string }[] = [
  { keys: ["⌘K", "Ctrl+K"], text: "打开指挥台" },
  { keys: ["/"], text: "聚焦星系页搜索框" },
  { keys: ["G"], text: "打开星图目录" },
  { keys: ["H"], text: "返回星系" },
  { keys: ["?"], text: "打开舰长手册" },
  { keys: ["T"], text: "切换配色" },
  { keys: ["R"], text: "重新扫描项目" },
  { keys: ["方向键", "Tab"], text: "切换选中的恒星" },
  { keys: ["Enter"], text: "进入选中恒星的档案" },
  { keys: ["S"], text: "发射或回收选中的恒星" },
  { keys: ["L"], text: "打开航行日志台" },
  { keys: ["O"], text: "在浏览器打开运行中的项目" },
  { keys: ["F"], text: "把镜头飞向选中的恒星" },
  { keys: ["+", "-", "0"], text: "放大 / 缩小 / 复位镜头" },
  { keys: ["Esc"], text: "关闭覆盖层 / 返回上一层 / 清空搜索" },
];
const MOUSE: { gesture: string; text: string }[] = [
  { gesture: "悬停", text: "查看恒星名称、状态与端口" },
  { gesture: "单击", text: "选中恒星，底部弹出操作条" },
  { gesture: "双击", text: "打开这颗恒星的星球档案" },
  { gesture: "右键", text: "快速发射或回收项目" },
  { gesture: "滚轮", text: "以指针为锚点缩放星图" },
  { gesture: "拖拽", text: "平移星系，观察边缘的恒星" },
];
const PAGES: { page: string; key: string; text: string }[] = [
  { page: "星系", key: "H", text: "星图 + HUD，日常发射、回收、日志都在此完成" },
  { page: "星图目录", key: "G", text: "全项目表格，搜索 / 分组 / 筛选 / 排序 / 批量启停" },
  { page: "星球档案", key: "双击", text: "单项目驾驶舱：遥测、配置、告警、启停菜单" },
  { page: "项目日志", key: "L", text: "控制台 / 编译 / 应用日志，等级过滤与下载" },
  { page: "舰长手册", key: "?", text: "本页：规则、图例、快捷键" },
  { page: "设置", key: "—", text: "扫描文件夹、工具链与默认启动参数" },
];
const RULES = [
  "扫描到的每颗恒星都是一项工程；启动（发射）后沿弧线飞入在轨星系并绕核公转，回收时飞回母港。",
  "母港星系随累计使用次数升级，在轨星系随项目总数预分配（启动/回收时星系本身不动，只有恒星飞入飞出）。",
  "恒星大小 = 累计使用次数；亮度 = 近 7 天半衰活跃度。",
  "恒星颜色区分实现方式；绿色呼吸光晕表示运行中，琥珀光晕表示启动中，红色光晕表示端口冲突，飞行中的星球带粒子拖尾与渐隐轨迹。",
];

export function ManualPage({ stats, onOpenSettings }: ManualPageProps) {
  const uses = Math.max(0, stats?.totalUses ?? 0);
  let currentIndex = 0;
  LEVELS.forEach((l, i) => { if (uses >= l.min) currentIndex = i; });
  const next = LEVELS[currentIndex + 1];
  const span = next ? next.min - LEVELS[currentIndex].min : 0;
  const percent = next ? Math.max(0, Math.min(100, ((uses - LEVELS[currentIndex].min) / span) * 100)) : 100;

  return (
    <section className="studio-galaxy-page" data-page="manual" aria-label={t("舰长手册")}>
      <header className="studio-galaxy-head">
        <div>
          <div className="studio-galaxy-eyebrow">{t("MANUAL · 舰长手册")}</div>
          <h1 className="studio-galaxy-title">{t("舰长手册")}</h1>
          <p className="studio-galaxy-sub">{t("把项目看成一整个星系：规则、图例与快捷键。")}</p>
        </div>
        {onOpenSettings && <button className="studio-galaxy-btn" onClick={onOpenSettings}>{t("打开设置")}</button>}
      </header>

      <section className="studio-galaxy-panel studio-galaxy-hero">
        <div>
          <h2>{t("把项目看成一整个星系。")}</h2>
          <p>{t("发射它，恒星沿弧线进入在轨星系；回收它，恒星飞回母港。你不需要记住每个端口，只需要读懂这片星图。")}</p>
          <div className="studio-galaxy-stats">
            <div className="studio-galaxy-stat"><b>{stats?.projects ?? 0}</b><span>{t("母港恒星")}</span></div>
            <div className="studio-galaxy-stat"><b>{stats?.groups ?? 0}</b><span>{t("归属旋臂")}</span></div>
            <div className="studio-galaxy-stat"><b className="studio-galaxy-good">{stats?.running ?? 0}</b><span>{t("在轨项目")}</span></div>
            <div className="studio-galaxy-stat"><b>{uses.toLocaleString()}</b><span>{t("累计发射")}</span></div>
            <div className="studio-galaxy-stat"><b>{stats?.satellites ?? 0}</b><span>{t("卫星目录")}</span></div>
            <div className="studio-galaxy-stat"><b className={stats?.conflicts ? "studio-galaxy-bad" : undefined}>{stats?.conflicts ?? 0}</b><span>{t("端口冲突")}</span></div>
          </div>
        </div>
        <div className="studio-galaxy-figure" aria-hidden="true"><i className="studio-galaxy-figure-core" /></div>
      </section>

      <div className="studio-galaxy-grid-2">
        <section className="studio-galaxy-panel">
          <div className="studio-galaxy-section-head"><h2>{t("世界观")}</h2><span className="studio-galaxy-dim">{t("母港与在轨")}</span></div>
          <ul className="studio-galaxy-warns">
            {RULES.map((rule, i) => <li key={i}>{rule}</li>)}
          </ul>
        </section>
        <section className="studio-galaxy-panel">
          <div className="studio-galaxy-section-head"><h2>{t("星系等级")}</h2><span className="studio-galaxy-pill">LV.{currentIndex + 1} {LEVELS[currentIndex].name}</span></div>
          <div className="studio-galaxy-progress" role="progressbar" aria-valuenow={Math.round(percent)} aria-valuemin={0} aria-valuemax={100}>
            <i style={{ width: `${percent}%` }} />
          </div>
          <p className="studio-galaxy-sub">{next ? t("距离「{p0}」还差 {p1} 次发射。", { p0: (next.name), p1: ((next.min - uses).toLocaleString()) }) : t("已抵达最高等级。")}</p>
          <div className="studio-galaxy-levels" style={{ marginTop: "var(--sp-5)" }}>
            {LEVELS.map((l, i) => (
              <div className="studio-galaxy-level" key={l.name} data-current={i === currentIndex} data-done={i < currentIndex}>
                <i className="studio-galaxy-dot" aria-hidden="true" />
                <span>{l.name}</span><span className="studio-galaxy-mono">{l.min.toLocaleString()}{t("次")}</span>
              </div>
            ))}
          </div>
        </section>
      </div>

      <section className="studio-galaxy-panel">
        <div className="studio-galaxy-section-head"><h2>{t("键盘快捷键")}</h2><span className="studio-galaxy-dim">{t("鼠标看细节，键盘做决定")}</span></div>
        <div className="studio-galaxy-kv">
          {KEYS.map((k) => (
            <div className="studio-galaxy-kv-row" key={k.text}>
              <span>{k.keys.map((key) => <kbd className="studio-galaxy-kbd" key={key}>{key}</kbd>)}</span>
              <span className="studio-galaxy-dim">{k.text}</span>
            </div>
          ))}
        </div>
      </section>

      <div className="studio-galaxy-grid-2">
        <section className="studio-galaxy-panel">
          <div className="studio-galaxy-section-head"><h2>{t("鼠标手势")}</h2></div>
          <div className="studio-galaxy-kv">
            {MOUSE.map((m) => (
              <div className="studio-galaxy-kv-row" key={m.gesture}>
                <span className="studio-galaxy-pill">{m.gesture}</span><span className="studio-galaxy-dim">{m.text}</span>
              </div>
            ))}
          </div>
        </section>
        <section className="studio-galaxy-panel">
          <div className="studio-galaxy-section-head"><h2>{t("二级页面")}</h2></div>
          <div className="studio-galaxy-kv">
            {PAGES.map((p) => (
              <div className="studio-galaxy-kv-row" key={p.page}>
                <span><span className="studio-galaxy-pill">{p.page}</span> {p.key !== "—" && <kbd className="studio-galaxy-kbd">{p.key}</kbd>}</span>
                <span className="studio-galaxy-dim">{p.text}</span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </section>
  );
}
