# multi-muse 主题插件开发规范

> 适用版本：multi-muse v1.1.0 插件化主题体系
> 契约基线：`schemaVersion: 1` · 5 个 IPC 命令 · `--mm-*` 语义 Token · 4 个内置保留 ID · 5 条 Alma 原生 WebView 几何红线

multi-muse 的主题插件是**纯 CSS + JSON** 的本地扩展：不执行 JavaScript、不加载远程资源。你可以在应用数据目录的 `themes/` 下编写目录插件或单文件插件，在设置中重新加载即可热更新，无需重启应用。

---

## 1. 快速开始（3 步）

1. **点击「创建示例插件」**：打开 multi-muse 的主题 / 外观设置，点击「创建示例插件」。应用会生成：
   ```text
   <app_data_dir>/themes/my-retro-custom/
     ├── manifest.json
     └── theme.css
   ```
   若 `my-retro-custom` 已存在，会自动顺延为 `my-retro-custom-2`、`my-retro-custom-3`……（最多 50 个）。
2. **编辑 `manifest.json` / `theme.css`**：可直接在设置中点击「打开主题目录」定位。修改 `manifest.json` 的 `name`、`tokens`、`preview`，或在 `theme.css` 里追加安全 CSS。保存文件即可。
3. **点击「重新加载插件」**：应用会重新扫描 `<app_data_dir>/themes/`，新插件与改动立即出现在主题列表中并生效，无需重启。随后可将当前主题切回 `default` 一键恢复默认。

> **导入与安装方式**：设置页「导入主题」文件选择器适用于**单文件 `.theme.json`**（含内联 `css`）或**独立 `.css` 文件**（会自动包装为 `custom-<文件名>` 插件）。如果插件是带外部 `cssFile` 的**目录插件**，请直接把整个插件文件夹放入 `<app_data_dir>/themes/` 后点击「重新加载插件」；直接单选目录里的 `manifest.json` 会被提示拒绝，以防静默丢失外部 CSS。手动放入或导入后均需点「重新加载插件」；不需要的插件可在设置中点击「删除插件」，内置主题 ID 受保护不可删除、不可覆盖。

### 平台主题目录

| 平台 | 主题插件目录 |
| --- | --- |
| macOS | `~/Library/Application Support/com.zzzzes.multimuse/themes/` |
| Windows | `%APPDATA%\com.zzzzes.multimuse\themes\` |
| Linux | `~/.local/share/com.zzzzes.multimuse/themes/` |

---

## 2. 插件形态与目录规范

应用支持两种用户插件形态，均**禁止符号链接**（包括主题目录自身、插件目录、`manifest.json`、`theme.css` 与单文件插件）。

### 2.1 目录插件（推荐）

```text
<themes_dir>/
  <id>/
    manifest.json        必需，文件大小 ≤ 64 KiB，UTF-8
    theme.css            可选，文件大小 ≤ 256 KiB；可由 manifest.cssFile 指定文件名，默认 theme.css
```

- `manifest.id` 必须与目录名 `<id>` 完全一致，否则该插件会加载失败。
- `cssFile` 只能是**单个文件名**：不得为空、不得包含 `/`、`\`、`..`、`:`、首尾空白或控制字符，长度 ≤ 128 字符。
- 如果既没有 `cssFile`，目录里也没有 `theme.css`，会回退使用 manifest 内联的 `"css"` 字段（可以为空）。
- 目录内其他普通文件会被忽略；以 `.` 开头的隐藏条目会被跳过。
- **安装方式**：目录插件（尤其是带外部 `cssFile` 或 `theme.css` 的插件）请把整个插件文件夹直接放入 `<themes_dir>/` 后点击「重新加载插件」。设置页「导入主题」文件选择器只接收单文件 `.theme.json` 或独立 `.css`；直接单选目录里的 `manifest.json` 会被提示拒绝，以防静默丢失外部 CSS。

### 2.2 单文件插件

```text
<themes_dir>/
  <id>.theme.json        必需，文件大小 ≤ 256 KiB，UTF-8
```

- 文件名必须为 `<id>.theme.json`，且 JSON 中的 `"id"` 必须与 `<id>` 完全一致。
- 单文件插件不支持 `cssFile`（存在非空值会加载失败），请把样式写在 JSON 的 `"css"` 字段中。
- 适合分享单个文件的小体量主题。
- 可在设置页点击「导入主题」直接选择 `.theme.json`（或选择独立 `.css` 文件，自动包装为 `custom-<文件名>` 插件）；也可手动放入 `<themes_dir>/<id>.theme.json` 后点击「重新加载插件」。

### 2.3 ID 与 schema 规则

- **合法 ID**：`^[a-z0-9][a-z0-9_-]{0,47}$`（1–48 个字符，只允许小写字母、数字、`-`、`_`，且首字符不能是 `-` 或 `_`）。
- **Windows 保留设备名不可用**：`con`、`prn`、`aux`、`nul`、`com1`–`com9`、`lpt1`–`lpt9`（大小写不敏感）不可用作插件 ID，即使符合上述正则也会被拒绝。
- **schemaVersion 必须为 `1`**，其他值会被拒绝。
- 以下 4 个内置 ID 为保留值，用户插件**不可覆盖、不可导入、不可删除**：
  - `default` — Alma 极简石墨 / Alma Graphite（官方默认：无彩色石墨体系，纯白 / 深石墨双极性）
  - `alma-soft-dark` — Alma 柔和深灰 / Alma Soft Dark（专为中文长文防晕光调校：柔和深灰 + 暖白纸面）
  - `retro-platinum` — 经典白金 / Retro Platinum（低饱和复古插件示例）
  - `retro-instrument` — 复古仪器 / Retro Instrument（低饱和精密仪表插件示例）
- 同一 ID 只允许出现一次；重复 ID 会在 `list_theme_plugins` 的 `errors` 中报告。
- 插件列表按 `id` 字典序返回；单个插件加载失败不会影响其他插件加载。

---

## 3. manifest.json 字段速查

```json
{
  "schemaVersion": 1,
  "id": "retro-cassette",
  "name": "Retro Cassette",
  "nameZh": "复古磁带",
  "description": "Warm low-saturation cassette-era palette.",
  "descriptionZh": "低饱和磁带年代暖色调。",
  "version": "1.0.0",
  "author": "Your Name",
  "modes": ["light", "dark"],
  "preview": {
    "light": { "bg": "#ebe4d6", "surface": "#f6f1e6", "accent": "#7a5a3f", "text": "#2e2922" },
    "dark": { "bg": "#1f1c17", "surface": "#28241e", "accent": "#c8a67a", "text": "#ece4d6" }
  },
  "tokens": {
    "light": { "--mm-bg": "#ebe4d6", "--mm-surface": "#f6f1e6" },
    "dark": { "--mm-bg": "#1f1c17", "--mm-surface": "#28241e" }
  },
  "cssFile": "theme.css"
}
```

| 字段 | 类型 | 必需 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `schemaVersion` | `number` | 是 | — | 必须为 `1` |
| `id` | `string` | 是 | — | 合法 ID，且与目录名 / 文件名一致；不可占用内置 ID |
| `name` | `string` | 是 | — | 非空展示名称（通常为英文名） |
| `nameZh` | `string` | 否 | — | 中文展示名称，空字符串会被忽略 |
| `description` | `string` | 否 | `""` | 英文或默认描述 |
| `descriptionZh` | `string` | 否 | — | 中文描述 |
| `version` | `string` | 否 | `"1.0.0"` | 插件版本号 |
| `author` | `string` | 否 | `""` | 作者署名 |
| `modes` | `("light" \| "dark")[]` | 否 | `["light", "dark"]` | 支持的极性；非法项会被忽略并产生 warning；去重后为空则回退双极性 |
| `preview` | `{ light?, dark? }` | 否 | — | 每个极性含 `{ bg, surface, accent, text }` 四个颜色字符串；不安全配色整组忽略并产生 warning |
| `tokens` | `{ light: Record<string,string>, dark: Record<string,string> }` | 否 | `{}` | 语义 Token 表；键必须 `--mm-` 开头，非法键 / 值会被丢弃并产生 warning；仅提供单一极性时另一极性自动回退默认主题变量 |
| `css` | `string` | 否 | `""` | 内联 CSS；必须通过安全审计，否则整个插件加载失败 |
| `cssFile` | `string` | 否 | `"theme.css"`（目录插件） | 仅目录插件可用；单文件名，禁止路径分隔符、`..` 与 `:`；单文件插件禁止非空 `cssFile` |

加载结果（`ThemePluginPackage`）会补充只读字段：`source: "user"`、`dirPath`（目录插件路径）、`css`（最终 CSS 文本）、`warnings`（被忽略的 Token / 配色 / 模式提示）。

### Token 校验规则

- 键名必须是 `--mm-` 开头、总长度 ≤ 64，且 `--mm-` 之后只能包含小写字母、数字与 `-`（例如 `--mm-bg`、`--mm-accent-hover`）。
- 值长度 ≤ 256 字符，会去除首尾空白；**禁止**换行、花括号 `{` `}`、分号 `;`，以及危险 CSS 语法（`url()`、`expression()`、`behavior:`、`-moz-binding`、`@import`、`</style` 等）。
- 非法 Token 会被静默丢弃并写入 `warnings`，不会导致整个插件加载失败；请以 `warnings` 为空作为发布检查项。

### 校验报错与排错

`list_theme_plugins` 返回 `{ themesDir, plugins, errors }`，其中每条错误为 `{ id, path, error }`。常见原因：

| 报错关键词 | 可能原因 |
| --- | --- |
| `非法的主题插件 ID` | ID 不匹配 `^[a-z0-9][a-z0-9_-]{0,47}$` |
| `内置主题插件 ID 不可覆盖或删除` | 使用了 `default` / `alma-soft-dark` / `retro-platinum` / `retro-instrument` |
| `禁止覆写受保护的布局变量` / CSS 安全校验失败并提示 `--mm-sidebar-w` 等 | 在任意选择器（含 `:root`）下重新赋值或通过 `@property` 注册 `--mm-sidebar-w` / `--mm-topbar-h` / `--wx-rail-w` / `--wx-list-w` / `--wx-list-search-pl` / `--wx-stage-header-pl`，或把它们声明为 manifest Token 键 |
| `manifest.id ... 不一致` | JSON 里的 `id` 与目录名或 `<id>.theme.json` 文件名不一致 |
| `不支持的主题插件 schemaVersion` | `schemaVersion` 不是 `1` |
| `超过大小上限` | `manifest.json` > 64 KiB、CSS > 256 KiB 或单文件 > 256 KiB |
| `不允许符号链接` | 主题目录、插件目录或文件是符号链接 |
| `manifest.json 解析失败` | JSON 语法错误或缺少必需字段 |
| `CSS 安全校验失败` | CSS 命中了禁用语法或远程资源 |
| `单文件主题插件不支持 cssFile` | 单文件插件里写了非空 `cssFile` |
| `存在重复的主题插件 ID` | 同一 ID 同时出现在多个目录 / 单文件插件中 |

---

## 4. `--mm-*` 语义 Token 速查表

插件在 `tokens.light` / `tokens.dark` 中声明语义 Token，宿主按当前极性注入为 CSS 变量；`theme.css` 中可直接 `var(--mm-...)` 引用。**manifest 中的 Token 键必须以 `--mm-` 开头**；`theme.css` 里如需定义私有变量也建议使用 `--mm-` 前缀，但不要覆盖宿主契约名以外的原生几何规则。

> **单极性自动回退**：仅提供单一极性（例如只配置 `tokens.light` 而未配置 `tokens.dark`）时，缺失的另一极性会自动回退为默认主题变量，不会产生深浅反色冲突。仍建议同时检查亮 / 暗两种极性下的可读性与对比度。

### 4.1 极简别名（6 个）

适合快速起步的小体量主题；只定义这几个别名即可获得完整的基础配色变化。

| Token | 用途 |
| --- | --- |
| `--mm-bg` | 应用整体背景 |
| `--mm-surface` | 卡片 / 面板 / 内容表面 |
| `--mm-accent` | 主强调色（选中态、主按钮、链接） |
| `--mm-text` | 主文字色 |
| `--mm-border-subtle` | 细微分隔线与弱边框 |
| `--mm-radius-sm` | 小圆角（按钮、输入框、标签） |

### 4.2 细粒度变量（26 个）

需要精细控制导航、列表、气泡与排版时使用：

| Token | 用途 |
| --- | --- |
| `--mm-rail-bg` | 单统一侧栏（`.alma-sidebar`）背景 |
| `--mm-list-bg` | 侧栏列表列（`.wx-middle-col`）背景 |
| `--mm-list-hover` | 列表悬停态表面 |
| `--mm-list-active` | 列表选中态表面 |
| `--mm-header-bg` | 42px 面包屑顶栏（`.wx-stage-header`）背景 |
| `--mm-stage-bg` | 主舞台与聊天区背景 |
| `--mm-drawer-bg` | 右侧详情抽屉背景 |
| `--mm-card-bg` | 卡片与信息面板背景 |
| `--mm-input-bg` | 输入框背景 |
| `--mm-composer-bg` | 居中悬浮圆角输入台（`.alma-composer-card`）背景 |
| `--mm-border` | 常规边框色 |
| `--mm-border-strong` | 强调边框 / 聚焦边框 |
| `--mm-text` | 主文字色 |
| `--mm-text-sub` | 次级文字色 |
| `--mm-text-muted` | 弱化说明文字色 |
| `--mm-accent` | 主强调色 |
| `--mm-accent-hover` | 主强调色悬停态 |
| `--mm-accent-fg` | 强调色表面上的前景文字色 |
| `--mm-bubble-user` | 用户消息气泡背景 |
| `--mm-bubble-user-text` | 用户消息气泡文字 |
| `--mm-bubble-ai` | AI 消息气泡背景 |
| `--mm-online` | 在线 / 健康状态指示色 |
| `--mm-radius` | 常规圆角（卡片、面板） |
| `--mm-radius-sm` | 小圆角（按钮、输入框、标签） |
| `--mm-font-ui` | 界面字体栈（本地字体，禁止远程字体） |
| `--mm-font-mono` | 等宽字体栈（代码、时间、状态） |

> 编写主题时请优先固定 `bg` / `surface` / `text` / `accent` 的对比度（正文 ≥ 4.5:1），再微调细粒度表面；亮色与暗色极性建议同时提供。

---

## 5. 安全限制与几何红线

### 5.1 CSS 安全审计

宿主会对所有 CSS（包括 `theme.css`、内联 `css`、以及 `import_theme_plugin` 传入的自定义 CSS）做规范化审计：先剥离注释、循环解码 CSS 转义并转小写，再匹配危险模式。以下内容一律拒绝：

- 闭合 style 标签：`</style`（大小写、转义均拦截）
- 样式导入：`@import`
- 远程 / 危险资源：`url()` 与 `image-set()` 中禁止远程 `http(s)://` / `//` URL，以及 `javascript:`、`vbscript:`、`file:`、`data:text/`、`data:image/svg...` 等危险资源
- 脚本执行类语法：`expression(`、IE 遗留的 `behavior:` 属性、`-moz-binding`
- 任何外部字体、外部图片、外部样式表或 CDN 资源（禁止远程 URL 引用；主题应保持零外链）

其他边界：

- **只允许 manager WebView 调用主题命令**：其余子 WebView 调用会被直接拒绝。
- **符号链接一律拒绝**：不跟随指向主题目录之外的链接。
- **文件大小与 UTF-8 限制**：manifest ≤ 64 KiB，CSS ≤ 256 KiB，单文件插件 ≤ 256 KiB；导入的 manifest JSON ≤ 256 KiB。
- **Token / 预览配色清洗**：不接受换行、分号、花括号或危险 CSS 语法。
- **合法现代 CSS 正常支持**：`overscroll-behavior`、`scroll-behavior` 等现代属性不会被误判为 IE 遗留的 `behavior:` 属性，可正常使用；禁止的只是上述脚本执行类语法与远程资源。
- **受保护布局变量前后端双端拦截**：宿主布局几何（Alma 侧栏 / 42px 顶栏 / 列表内边距）由宿主独占写入，以下 6 个自定义属性禁止在任何选择器（含 `:root`）下重新赋值，也不能作为 manifest Token 键声明：
  - `--mm-sidebar-w`、`--mm-topbar-h`（Alma 侧栏宽度 / 面包屑顶栏高度）
  - `--wx-rail-w`、`--wx-list-w`、`--wx-list-search-pl`、`--wx-stage-header-pl`（宿主沿用的 `--wx-*` 布局变量）

  前端 `auditThemeCss` / `isValidThemeTokenKey`（`src/utils/themePlugins.ts`）与 Rust `audit_css` / Token 键校验（`src-tauri/src/theme_plugins.rs`，`PROTECTED_LAYOUT_CUSTOM_PROPERTIES`）会先剥离注释、解码 CSS 转义并转小写，再匹配「属性名 + 可选空白 + `:`」的赋值形式；命中即判定 CSS 不安全、整个插件加载失败。**只读引用始终放行**：`padding-left: var(--mm-sidebar-w)`、`calc(var(--wx-stage-header-pl, 16px) + 8px)` 等 `var()` 消费不会命中拦截。
- 主题插件**不包含任何脚本执行能力**；请勿在 CSS 中尝试加载远程资源。

### 5.2 5 条原生 WebView 几何红线（Alma 侧栏体系）

主题插件只负责配色与安全视觉细节。运行时通过 CSS `@layer mm-guard`（在 `src/styles/theme-host.css` 首行声明，并在主题样式层尾部注入 `#mm-theme-geometry-guard`）锁定以下 5 条几何红线及其盒模型属性（`box-sizing`、`min-width` / `max-width`、`margin` 等）。由于分层中的 `!important` 声明优先级高于未分层插件中的 `!important`，主题插件即使使用 `!important` 也无法覆盖护栏规则，从而保证子 WebView 与原生布局逐像素对齐：

| 红线 | 选择器 | 锁定要求 |
| --- | --- | --- |
| 面包屑顶栏 | `.wx-stage-header` | 固定高度 `42px`（`height` / `min-height` / `max-height` 均为 `42px`，`flex: 0 0 42px`），且无上下外边距 |
| 子 WebView 挂载孔 | `.wx-webview-mount-hole` | `background` / `background-color` / `background-image` 保持透明 |
| 详情抽屉 | `.wx-detail-drawer` | 固定宽度 `258px`（`width` / `min-width` / `max-width` 均为 `258px`，`flex: 0 0 258px`），左右外边距归零 |
| 内置浏览器分栏拖条 | `#bb-split-resizer`、`.bb-split-resizer` | 固定宽度 `8px`（`width` / `min-width` / `max-width` 均为 `8px`，`flex: 0 0 8px`） |
| 折叠态归零 | `.alma-sidebar.is-collapsed`、`.wx-middle-col.is-collapsed` | `width` / `min-width` / `max-width` 归零、`flex: 0 0 0px`，`padding` / `margin` 归零，左右边框宽归零、`box-shadow: none`，匹配 `getDesktopLeftPaneWidth()` 公式 |

编写提示：

- 不要覆盖上述选择器的高度、宽度、边距、边框宽、透明背景、盒模型（`box-sizing` / `min-width` / `margin`）或定位属性；即使写了 `!important` 也会被 `@layer mm-guard` 中的 `#mm-theme-geometry-guard` 规则压回。
- **禁止声明 `@layer mm-guard`**：该层由宿主 `theme-host.css` 独占声明，主题插件 CSS 不得声明同名层（包括 `@layer mm-guard { ... }` 或 `@layer mm-guard, ...` 等写法），否则会破坏护栏的优先级保证。
- **不要重新赋值或 `@property` 注册受保护的布局变量**：`--mm-sidebar-w` / `--mm-topbar-h` 与 `--wx-rail-w` / `--wx-list-w` / `--wx-list-search-pl` / `--wx-stage-header-pl` 由宿主维护并与原生 WebView 坐标对齐，在 `theme.css`、Token 或 `@property` 规则中覆写/注册均会被前后端安全审计直接拒绝（见 5.1）；如需跟随侧栏宽度，只能在 `var()` 中只读引用。
- 不要改动 macOS / Windows / 移动端安全区变量。
- 需要精细调整时，优先修改 `--mm-*` Token，或仅调整颜色、阴影、圆角、字体与普通内容容器的表面样式。

---

## 6. 5 个主题插件 IPC 命令

全部命令只允许 `manager` WebView 调用（Tauri 权限已在 `capabilities/manager.json` 声明）：

| 命令 | 参数 | 返回 | 说明 |
| --- | --- | --- | --- |
| `list_theme_plugins` | 无 | `ThemePluginListResult` | 重新扫描 `<dataDir>/themes/`，返回 `themesDir`、`plugins` 与 `errors`；每次调用都会读取最新磁盘内容（热重载入口） |
| `import_theme_plugin` | `manifestJson: string`，`customCss?: string`（camelCase） | `ThemePluginPackage` | 校验后写入 `<themes>/<id>/manifest.json` 与可选 `theme.css`；拒绝内置 ID、重复 ID 与不安全 CSS，失败时清理半成品目录 |
| `delete_theme_plugin` | `pluginId: string` | `void` | 删除 `<themes>/<id>/` 或 `<themes>/<id>.theme.json`；拒绝符号链接与内置 ID |
| `open_themes_dir` | 无 | `string` | 确保主题目录存在、首次写入 `README.txt` 说明，并在桌面端打开目录，返回目录路径 |
| `create_sample_theme_plugin` | 无 | `ThemePluginPackage` | 创建 `my-retro-custom` 示例目录插件（已存在则顺延编号），生成 `manifest.json` 与 `theme.css` 并返回加载结果 |

前端调用示例：

```ts
import { invoke } from "@tauri-apps/api/core";

const list = await invoke<ThemePluginListResult>("list_theme_plugins");
const sample = await invoke<ThemePluginPackage>("create_sample_theme_plugin");
const imported = await invoke<ThemePluginPackage>("import_theme_plugin", {
  manifestJson,
  customCss: cssText,
});
const themesDir = await invoke<string>("open_themes_dir");
await invoke<void>("delete_theme_plugin", { pluginId: sample.id });
```

---

## 7. 完整示例：复古磁带（可复制即用）

把下面两个文件放到 `<app_data_dir>/themes/retro-cassette/`（或在设置中创建示例插件后替换内容），点击「重新加载插件」即可使用。ID、Token 与 CSS 均满足 schemaVersion 1 与安全审计。

### `themes/retro-cassette/manifest.json`

```json
{
  "schemaVersion": 1,
  "id": "retro-cassette",
  "name": "Retro Cassette",
  "nameZh": "复古磁带",
  "description": "Warm low-saturation cassette-era palette with fine borders and soft paper surfaces.",
  "descriptionZh": "低饱和磁带年代暖色调，搭配细边框与柔和纸面。",
  "version": "1.0.0",
  "author": "Your Name",
  "modes": ["light", "dark"],
  "preview": {
    "light": {
      "bg": "#ebe4d6",
      "surface": "#f6f1e6",
      "accent": "#7a5a3f",
      "text": "#2e2922"
    },
    "dark": {
      "bg": "#1f1c17",
      "surface": "#28241e",
      "accent": "#c8a67a",
      "text": "#ece4d6"
    }
  },
  "tokens": {
    "light": {
      "--mm-bg": "#ebe4d6",
      "--mm-surface": "#f6f1e6",
      "--mm-accent": "#7a5a3f",
      "--mm-accent-hover": "#644a34",
      "--mm-accent-fg": "#fbf7ee",
      "--mm-text": "#2e2922",
      "--mm-text-sub": "#4f473b",
      "--mm-text-muted": "#6e6455",
      "--mm-border-subtle": "rgba(92, 78, 60, 0.2)",
      "--mm-border": "rgba(92, 78, 60, 0.28)",
      "--mm-border-strong": "rgba(92, 78, 60, 0.42)",
      "--mm-rail-bg": "#e3dccd",
      "--mm-list-bg": "#efe9dc",
      "--mm-list-hover": "#e6dfd0",
      "--mm-list-active": "#dfd5c3",
      "--mm-header-bg": "#e9e2d3",
      "--mm-stage-bg": "#ebe4d6",
      "--mm-drawer-bg": "#f1ecdf",
      "--mm-card-bg": "#f6f1e6",
      "--mm-input-bg": "#fbf7ee",
      "--mm-composer-bg": "#f3ede1",
      "--mm-bubble-user": "#7a5a3f",
      "--mm-bubble-user-text": "#fbf7ee",
      "--mm-bubble-ai": "#e8e0cf",
      "--mm-online": "#4f7a5a",
      "--mm-radius": "10px",
      "--mm-radius-sm": "6px",
      "--mm-font-ui": "\"PingFang SC\", \"Microsoft YaHei\", sans-serif",
      "--mm-font-mono": "\"SF Mono\", \"Cascadia Mono\", Consolas, monospace"
    },
    "dark": {
      "--mm-bg": "#1f1c17",
      "--mm-surface": "#28241e",
      "--mm-accent": "#c8a67a",
      "--mm-accent-hover": "#d9b98c",
      "--mm-accent-fg": "#211a10",
      "--mm-text": "#ece4d6",
      "--mm-text-sub": "#c9bfae",
      "--mm-text-muted": "#9f9481",
      "--mm-border-subtle": "rgba(214, 196, 168, 0.16)",
      "--mm-border": "rgba(214, 196, 168, 0.22)",
      "--mm-border-strong": "rgba(214, 196, 168, 0.36)",
      "--mm-rail-bg": "#1a1713",
      "--mm-list-bg": "#24201a",
      "--mm-list-hover": "#2c2720",
      "--mm-list-active": "#342e25",
      "--mm-header-bg": "#231f19",
      "--mm-stage-bg": "#1f1c17",
      "--mm-drawer-bg": "#25211b",
      "--mm-card-bg": "#28241e",
      "--mm-input-bg": "#17140f",
      "--mm-composer-bg": "#24201a",
      "--mm-bubble-user": "#c8a67a",
      "--mm-bubble-user-text": "#211a10",
      "--mm-bubble-ai": "#322c24",
      "--mm-online": "#8fbb9a",
      "--mm-radius": "10px",
      "--mm-radius-sm": "6px",
      "--mm-font-ui": "\"PingFang SC\", \"Microsoft YaHei\", sans-serif",
      "--mm-font-mono": "\"SF Mono\", \"Cascadia Mono\", Consolas, monospace"
    }
  },
  "cssFile": "theme.css"
}
```

### `themes/retro-cassette/theme.css`

```css
/* Retro Cassette — multi-muse 主题插件示例
   仅使用 --mm-* 语义 Token 与纯 CSS，不引用任何外部资源。 */

:root {
  --mm-retro-border: 1px solid var(--mm-border-subtle);
  --mm-retro-inset: inset 0 1px 0 rgba(255, 255, 255, 0.32);
}

/* 温和的旧纸质感与细边框 */
button,
input,
select,
textarea {
  border: var(--mm-retro-border);
  border-radius: var(--mm-radius-sm);
  border-color: var(--mm-border);
}

button {
  box-shadow: var(--mm-retro-inset);
}

.card,
.panel,
.section {
  background: var(--mm-card-bg, var(--mm-surface));
  border: var(--mm-retro-border);
}

/* 单统一侧栏与 42px 面包屑顶栏：只调边框色，不碰几何（高度 / 宽度由护栏锁定） */
.alma-sidebar,
.wx-stage-header {
  border-color: var(--mm-border-subtle);
}

/* 居中悬浮圆角输入台：柔和纸面 + 细边框 */
.alma-composer-card {
  border-color: var(--mm-border);
  box-shadow: var(--mm-retro-inset);
}

/* 当前选中的会话行：Alma 纯白浮卡选中态上叠加一枚细强调条 */
.wx-chat-row.active {
  box-shadow: inset 2px 0 0 var(--mm-accent);
}

/* 允许：在 var() 中只读引用宿主布局变量，让详情抽屉内边距与顶栏左内边距对齐
   （被安全审计拒绝的是 `--mm-sidebar-w: 120px` 这类重新赋值） */
.wx-detail-drawer {
  padding-left: var(--wx-stage-header-pl, 16px);
}

::selection {
  background: var(--mm-accent);
  color: var(--mm-accent-fg);
}
```

> 单文件插件只需把上述内容合并为 `themes/retro-cassette.theme.json`：保留 `manifest.json` 的全部字段，删除 `cssFile`，新增 `"css": "..."` 字符串字段即可（单文件总大小 ≤ 256 KiB）。

---

## 8. 宿主实现坐标（维护者参考）

| 模块 | 职责 |
| --- | --- |
| `src-tauri/src/theme_plugins.rs` | 目录 / 单文件插件加载、ID 与 schema 校验（4 个内置保留 ID）、CSS 安全审计（含受保护布局变量 `PROTECTED_LAYOUT_CUSTOM_PROPERTIES` 赋值拦截）、Token / 预览清洗、导入 / 删除 / 示例插件与打开目录 |
| `src/utils/themePlugins.ts` | 4 套内置主题定义（`default` / `alma-soft-dark` / `retro-platinum` / `retro-instrument`）、前端 `auditThemeCss` / `isValidThemeTokenKey` 布局变量拦截、热重载状态、导入 / 删除 / 示例插件交互与主题应用，并导出 `THEME_GEOMETRY_GUARD_CSS` |
| `src/styles/theme-host.css` | 主题宿主样式层（首行声明 `@layer mm-guard`）与 `--mm-*` Token 落点，映射 Alma 侧栏 / 顶栏 / 输入台 / 设置页选择器，尾部注入 `#mm-theme-geometry-guard` 锁定 5 条几何红线与盒模型保护 |
| `src/styles/alma-desktop.css` | Alma 桌面视觉系统（限定 `.desktop-shell.wx-desktop` / `.alma-shell` / `.alma-settings-modal` 作用域）：`.alma-sidebar` / `.wx-stage-header` / `.alma-composer-card` 等 Alma 选择器的宿主样式来源，仅消费 `--mm-*` Token（文件内 `--alma-*` 为桌面私有派生量，不属于插件契约）；在 `mobile-wx.css` 之后、`theme-host.css` 之前引入，运行时主题插件层叠在其后 |
| `src-tauri/src/lib.rs` | 5 个 `#[tauri::command]` 命令注册与 manager WebView 边界检查 |
| `src-tauri/capabilities/manager.json` | `allow-list-theme-plugins` 等 5 项能力声明 |

更多架构信息见 [`docs/architecture.md`](architecture.md)。
