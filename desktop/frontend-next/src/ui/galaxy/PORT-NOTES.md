---
owner: @esengine
backup: @SivanCola
status: active
reviewed: 2026-12-18
---

# 星云页深度视觉对齐移植清单（vt）

来源：`project-console/web/src/galaxy/engine.ts`（2012 行）+ `GalaxyHome.vue`（2114 行），只读不改。
目标：`desktop/frontend-next/src/ui/galaxy/`，主题跟随 Studio（`document.documentElement.dataset.theme`）。

## 原版关键实现（已逐段读）

### engine.ts 绘制管线（按帧顺序）
1. `bakeBackdrop()`（1295）：半分辨率 canvas 烘焙底色 `createRadialGradient(bg[2]→bg[1]→bg[0])` + 6 片星云云团（固定世界坐标，缩放平移不跟随，保留纵深）；暗色 `lighter`、亮色 `multiply`（云团色先 mix 白 0.35、alpha 减半）。
2. `drawField()`（1344）：全屏背景星点，`pan*0.15` 视差，闪烁 `sin(t*sp+ph)`；亮色 alpha×0.55。
3. `drawGalaxy('home')`（1499）：`hazeSprite` 旋转 `time*0.011`、scale(R, R*squash)、暗色 `lighter`/亮色 `multiply`；母港旋臂。
4. `drawGalaxy('orbit')`（1519）：`hazeSprite` + 虚线环（orbit 色，随在轨数 alpha）。
5. `drawStars(k)`（1589）：两遍（非飞行/飞行）；每颗 `glowSprite` 光晕（半径按 heat 与 flash，屏幕像素封顶）+ `orbSprite` 本体 + `drawDecor`。屏幕外跳过。亮色 source-over、暗色 lighter。
6. `drawDecor`（1627）：编译=旋转吸积盘（虚线椭圆）；运行中=小行星绕轨（`t*1.5+phase`，椭圆 rx=2.2r/ry=rx*0.62，旋转 -0.4）；启动中=黄色脉动环 `sin(t*7)`；冲突=红环脉动 `sin(t*5)`；未启用=分段暗环。
7. `starColor`（1580）：冲突→bad；boot→accent；tomcat→tomcat；web→WEB_STAR；webroot→WEBROOT_STAR；其他→star。

### Sprite 配方
- `glowSprite`（1364）：128×128 radial `[0:0.52, .18:0.2, .5:0.055, 1:0]`。
- `orbSprite`（1385）：64×64 radial；暗色 `[0:#fff .98, .18:#fff .82, .46:color .96, .8:color .78, 1:0]`；亮色彩色实心核 + 浅高光。
- `hazeSprite`（1415）：720×720，缓存 key 含 tone/R/arms/colors；`lighter`。
  - 核心 radial：home 薄雾 mix(core,arm,.62) alpha .28；orbit alpha .66。
  - home 旋臂：`mulberry32(1337+arms*97)`，1500+homeR*2.2 点；arm=i%arms，u=rnd^.72。
  - 角度 th=arm*TAU/arms+twist*u+gauss*(0.1+0.2u)；半径 r=0.07+0.9u。
  - size=.6+rnd*2；alpha=(.035+rnd*.14)*(1-.6u)*boost；另有臂间星尘 n*.35。
  - orbit 盘 radial + 每 ring 240 点（gauss .012）。

### 常量
TAU；zoom .5–6；HOME_MIN 190 / HOME_MAX 420 / GROWTH 700；ORBIT_CORE 62 / ORBIT_GAP 40 / ORBIT_FIRST 6 / ORBIT_STEP 4；GLOW_MAX_PX。

### Vue 侧栏/HUD 结构（GalaxyHome.vue）
- `<aside class="hud dock">`：快捷栏=在轨 / 常用 / 全部服务三段 + `dock-foot`（母港星系档案卡：等级/进度/累计/直径/距下一级 + legend 图例：Spring Boot/Tomcat/前端/传统Web/其它 + 状态计数）。
- 顶部 HUD：品牌 + 母港/在轨/累计 + 搜索 + 一键重启/停止全部 + 图标入口。
- 底部 HUD：航行播报（最新事件） + actionbar（发射/回收、重启、编译、日志、打开、档案，无选中时提示）。
- 右侧 zoombar：放大/缩小/复位/飞向选中/标签开关；帧率读数（P）。

## 我们的移植策略
- **不逐字搬 2012 行**：抽取上述绘制配方与常量，写一个紧凑但等价的 Canvas 引擎（保留 bakeBackdrop/drawField/glowSprite/orbSprite/hazeSprite/drawGalaxy/drawStars/drawDecor 的配方与数值）。
- 主题：读 `document.documentElement.dataset.theme === "dark"` 决定 light/dark；三套配色 nebula/mint/sunset 保留，深色用深空渐变。
- 数据契约不变：`GalaxyProject[]`（types.ts），props/回调保持，App/E 阶段接线不动。
- GalaxyHome 侧栏/HUD：按上面 Vue 结构用 React 重写，含母港档案卡与图例；窄屏（≤720px）侧栏变抽屉。
- 飞行弧线/发射动画：沿用现有 `flight` 状态 + engine 的贝塞尔发射实现（在 GalaxyCanvas 内）。

## 写域（并行）
- vt2：`src/ui/galaxy/GalaxyCanvas.tsx`（可重写）
- vt3：`src/ui/galaxy/GalaxyHome.tsx`（可重写）
- vt4：`src/ui/galaxy/galaxy.css`、`galaxy-view.css`（改）
- 禁止碰：App.tsx / Nav.tsx / Sidebar.tsx / port / types.ts / i18n / 共享 css。
