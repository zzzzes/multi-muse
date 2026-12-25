use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io::{ErrorKind, Read};
use std::path::{Path, PathBuf};

pub const BUILTIN_THEME_IDS: &[&str] =
  &["default", "retro-platinum", "retro-instrument", "alma-soft-dark"];

const SCHEMA_VERSION: u32 = 1;
const MAX_PLUGIN_ID_LEN: usize = 48;
const MAX_MANIFEST_BYTES: u64 = 64 * 1024;
const MAX_CSS_BYTES: u64 = 256 * 1024;
const MAX_SINGLE_FILE_BYTES: u64 = 256 * 1024;
const MAX_IMPORT_MANIFEST_BYTES: usize = 256 * 1024;
const MAX_TOKEN_KEY_LEN: usize = 64;
const MAX_TOKEN_VALUE_CHARS: usize = 256;
const MAX_CSS_FILE_NAME_LEN: usize = 128;
const THEMES_DIR_NAME: &str = "themes";
const SAMPLE_THEME_BASE_ID: &str = "my-retro-custom";
const SAMPLE_THEME_MAX_ATTEMPTS: u32 = 50;

const THEMES_README: &str = "\
multi-muse 主题插件目录 / Theme plugin directory
================================================

支持两种用户插件形态 / Two user plugin formats:

1. 目录插件（推荐）Directory plugin (recommended)
   themes/
     <plugin-id>/
       manifest.json   必需 required，<= 64 KiB
       theme.css       可选 optional，<= 256 KiB；也可由 manifest 的 cssFile 指定单文件名
                       optional; or a single filename declared via manifest cssFile

2. 单文件插件 Single-file plugin
   themes/<plugin-id>.theme.json   <= 256 KiB，可内联 \"css\" 字段 / may inline a \"css\" field

热重载 Hot reload:
  编辑或新增插件后，在设置中重新加载主题插件列表即可，无需重启应用。
  Edit files or add a plugin, then reload theme plugins in Settings; no app restart needed.

安全限制 Security limits:
  - 禁止符号链接 Symlinks are rejected.
  - 禁止 </style、@import、远程 url()、expression()、behavior:、-moz-binding 等危险语法。
    Closing style tags, @import, remote urls, CSS expression(), behavior and -moz-binding are blocked.
  - Token 键必须以 --mm- 开头，且值不能包含危险字符或换行。
    Token keys must start with --mm- and values must not contain dangerous syntax or line breaks.
  - 内置 ID（default / retro-platinum / retro-instrument / alma-soft-dark）不可覆盖或删除。
    Built-in IDs (default / retro-platinum / retro-instrument / alma-soft-dark) cannot be overwritten or deleted.
  - 受保护的布局变量（--wx-rail-w、--wx-list-w、--mm-sidebar-w、--mm-topbar-h 等）只能在 var() 中读取，
    重新赋值会被安全审计拒绝；也禁止声明 @layer mm-guard。
    Protected layout variables (--wx-rail-w, --wx-list-w, --mm-sidebar-w, --mm-topbar-h, ...) are read-only:
    reassigning them or declaring @layer mm-guard is rejected by the CSS audit.
";

const SAMPLE_THEME_CSS: &str = r#"/*
 * multi-muse 示例主题 / Sample theme: My Retro Custom
 * 温和复古色调 + 可编辑 Token + 精细边框微调。
 * Gentle retro palette with editable tokens and fine border tuning.
 *
 * 使用方式 How to edit:
 * 1. 直接修改下方变量与边框细节。Edit the variables and border details below.
 * 2. 在设置中重新加载主题插件即可生效，无需重启应用。
 *    Reload theme plugins in Settings; no app restart is required.
 *
 * 布局红线 / Layout guardrails:
 * - 受保护的布局变量（--mm-sidebar-w、--mm-topbar-h、--wx-rail-w、--wx-list-w 等）由宿主维护并与原生
 *   WebView 几何对齐，只能在 var() 中读取；任何重新赋值都会被安全审计拒绝。
 *   Protected layout variables (--mm-sidebar-w, --mm-topbar-h, --wx-rail-w, --wx-list-w, ...) are owned
 *   by the host and only readable via var(); reassigning them is rejected by the CSS audit.
 * - 不要声明 @layer mm-guard：该层由宿主 theme-host.css 独占，用于锁定侧栏 / 顶栏 / 抽屉 / 分隔条几何。
 *   Never declare @layer mm-guard: the host owns that layer to pin sidebar / top bar / drawer / resizer geometry.
 */

:root {
  --mm-retro-border: 1px solid var(--mm-border-subtle, rgba(122, 98, 76, 0.24));
  --mm-retro-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.45);
  --mm-retro-radius: var(--mm-radius-sm, 8px);
}

/* 统一侧栏与极简顶栏：精细边框 / Fine border tuning for the unified sidebar & slim top bar */
.alma-sidebar,
.wx-stage-header {
  border-color: var(--mm-border-subtle, rgba(122, 98, 76, 0.24));
}

/* 右侧详情抽屉 / Detail drawer */
.wx-detail-drawer {
  border-color: var(--mm-border-subtle, rgba(122, 98, 76, 0.2));
}

/* 当前选中的会话行 / Active chat row */
.wx-chat-row.active {
  border-radius: var(--mm-retro-radius);
}

button,
input,
select,
textarea {
  border-radius: var(--mm-retro-radius);
}

/* 温和的卡片质感 / Soft card surface treatment */
.card,
.panel,
.section {
  background: var(--mm-surface, #fbf7ef);
  box-shadow: var(--mm-retro-shadow);
}
"#;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThemePluginPreviewPalette {
  #[serde(default)]
  pub bg: String,
  #[serde(default)]
  pub surface: String,
  #[serde(default)]
  pub accent: String,
  #[serde(default)]
  pub text: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ThemePluginPreview {
  #[serde(default)]
  pub light: Option<ThemePluginPreviewPalette>,
  #[serde(default)]
  pub dark: Option<ThemePluginPreviewPalette>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ThemePluginTokenSets {
  #[serde(default)]
  pub light: BTreeMap<String, String>,
  #[serde(default)]
  pub dark: BTreeMap<String, String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThemePluginPackage {
  pub schema_version: u32,
  pub id: String,
  pub name: String,
  #[serde(default)]
  pub name_zh: Option<String>,
  pub description: String,
  #[serde(default)]
  pub description_zh: Option<String>,
  pub version: String,
  pub author: String,
  pub source: String,
  pub modes: Vec<String>,
  #[serde(default)]
  pub preview: Option<ThemePluginPreview>,
  pub tokens: ThemePluginTokenSets,
  pub css: String,
  pub warnings: Vec<String>,
  #[serde(default)]
  pub dir_path: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThemePluginLoadError {
  pub id: String,
  pub path: String,
  pub error: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThemePluginListResult {
  pub themes_dir: String,
  pub plugins: Vec<ThemePluginPackage>,
  pub errors: Vec<ThemePluginLoadError>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawThemeManifest {
  #[serde(default)]
  schema_version: u32,
  #[serde(default)]
  id: String,
  #[serde(default)]
  name: String,
  #[serde(default)]
  name_zh: Option<String>,
  #[serde(default)]
  description: String,
  #[serde(default)]
  description_zh: Option<String>,
  #[serde(default = "default_manifest_version")]
  version: String,
  #[serde(default)]
  author: String,
  #[serde(default)]
  modes: Vec<String>,
  #[serde(default)]
  preview: Option<ThemePluginPreview>,
  #[serde(default)]
  tokens: ThemePluginTokenSets,
  #[serde(default)]
  css: Option<String>,
  #[serde(default)]
  css_file: Option<String>,
}

fn default_manifest_version() -> String {
  "1.0.0".to_string()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ManifestWrite<'a> {
  schema_version: u32,
  id: &'a str,
  name: &'a str,
  #[serde(skip_serializing_if = "Option::is_none")]
  name_zh: Option<&'a str>,
  description: &'a str,
  #[serde(skip_serializing_if = "Option::is_none")]
  description_zh: Option<&'a str>,
  version: &'a str,
  author: &'a str,
  modes: &'a [String],
  #[serde(skip_serializing_if = "Option::is_none")]
  preview: Option<&'a ThemePluginPreview>,
  tokens: &'a ThemePluginTokenSets,
  #[serde(skip_serializing_if = "Option::is_none")]
  css_file: Option<&'a str>,
}

pub fn themes_dir(app_data_dir: &Path) -> PathBuf {
  app_data_dir.join(THEMES_DIR_NAME)
}

fn path_to_string(path: &Path) -> String {
  path.to_string_lossy().into_owned()
}

fn validate_plugin_id(id: &str) -> Result<(), String> {
  if id.is_empty() || id.len() > MAX_PLUGIN_ID_LEN {
    return Err(format!(
      "主题插件 ID 长度必须在 1..={MAX_PLUGIN_ID_LEN} 之间"
    ));
  }
  let bytes = id.as_bytes();
  let first_ok = bytes[0].is_ascii_lowercase() || bytes[0].is_ascii_digit();
  let rest_ok = bytes[1..]
    .iter()
    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-' || *b == b'_');
  if !first_ok || !rest_ok {
    return Err(format!("非法的主题插件 ID：{id}"));
  }
  if BUILTIN_THEME_IDS.contains(&id) {
    return Err(format!("内置主题插件 ID 不可覆盖或删除：{id}"));
  }
  if is_windows_reserved_name(id) {
    return Err(format!("主题插件 ID 为 Windows 保留设备名：{id}"));
  }
  Ok(())
}

fn is_windows_reserved_name(id: &str) -> bool {
  let lower = id.to_ascii_lowercase();
  if matches!(lower.as_str(), "con" | "prn" | "aux" | "nul") {
    return true;
  }
  let bytes = lower.as_bytes();
  if bytes.len() == 4 && (bytes.starts_with(b"com") || bytes.starts_with(b"lpt")) {
    return bytes[3].is_ascii_digit() && bytes[3] != b'0';
  }
  false
}

fn validate_css_file_name(name: &str) -> Result<(), String> {
  if name.is_empty() || name.len() > MAX_CSS_FILE_NAME_LEN {
    return Err("CSS 文件名长度非法".to_string());
  }
  if name != name.trim() {
    return Err("CSS 文件名不能包含首尾空白".to_string());
  }
  if name == "." || name.contains("..") {
    return Err("CSS 文件名禁止包含路径穿越".to_string());
  }
  if name.contains('/') || name.contains('\\') {
    return Err("CSS 文件名禁止包含路径分隔符".to_string());
  }
  if name.contains(':') {
    return Err("CSS 文件名禁止包含驱动器前缀或冒号".to_string());
  }
  if name.chars().any(|c| c.is_control() || c == '\0') {
    return Err("CSS 文件名禁止包含控制字符".to_string());
  }
  Ok(())
}

fn strip_css_comments(input: &str) -> String {
  let chars: Vec<char> = input.chars().collect();
  let mut out = String::with_capacity(input.len());
  let mut i = 0usize;
  let mut quote: Option<char> = None;
  while i < chars.len() {
    let c = chars[i];
    if let Some(active) = quote {
      out.push(c);
      if c == '\\' {
        if i + 1 < chars.len() {
          out.push(chars[i + 1]);
          i += 2;
        } else {
          i += 1;
        }
        continue;
      }
      if c == active {
        quote = None;
      }
      i += 1;
      continue;
    }
    if c == '"' || c == '\'' {
      quote = Some(c);
      out.push(c);
      i += 1;
      continue;
    }
    if c == '/' && i + 1 < chars.len() && chars[i + 1] == '*' {
      let mut j = i + 2;
      let mut closed = false;
      while j + 1 < chars.len() {
        if chars[j] == '*' && chars[j + 1] == '/' {
          j += 2;
          closed = true;
          break;
        }
        j += 1;
      }
      if !closed {
        j = chars.len();
      }
      i = j;
      continue;
    }
    out.push(c);
    i += 1;
  }
  out
}

fn decode_css_escapes(input: &str) -> String {
  let chars: Vec<char> = input.chars().collect();
  let mut out = String::with_capacity(input.len());
  let mut i = 0usize;
  while i < chars.len() {
    let c = chars[i];
    if c != '\\' {
      out.push(c);
      i += 1;
      continue;
    }
    i += 1;
    if i >= chars.len() {
      out.push('\\');
      break;
    }
    let next = chars[i];
    if next == '\n' || next == '\x0c' {
      i += 1;
      continue;
    }
    if next == '\r' {
      i += 1;
      if i < chars.len() && chars[i] == '\n' {
        i += 1;
      }
      continue;
    }
    if next.is_ascii_hexdigit() {
      let mut value: u32 = 0;
      let mut count = 0usize;
      while i < chars.len() && count < 6 && chars[i].is_ascii_hexdigit() {
        let digit = chars[i].to_digit(16).unwrap_or(0);
        value = value.saturating_mul(16).saturating_add(digit);
        i += 1;
        count += 1;
      }
      if i < chars.len() {
        let ws = chars[i];
        if ws == '\r' {
          i += 1;
          if i < chars.len() && chars[i] == '\n' {
            i += 1;
          }
        } else if ws == ' ' || ws == '\t' || ws == '\n' || ws == '\x0c' {
          i += 1;
        }
      }
      let decoded = if value == 0 {
        '\u{FFFD}'
      } else {
        char::from_u32(value).unwrap_or('\u{FFFD}')
      };
      out.push(decoded);
      continue;
    }
    out.push(next);
    i += 1;
  }
  out
}

fn normalize_css_for_audit(input: &str) -> String {
  // CSS lexing order: strip comments on the raw source (respecting string
  // literals), then decode backslash escapes once, then lowercase for audit.
  let stripped = strip_css_comments(input);
  let decoded = decode_css_escapes(&stripped);
  decoded.to_ascii_lowercase()
}

fn contains_css_function(haystack: &str, name: &str) -> bool {
  let bytes = haystack.as_bytes();
  let needle = name.as_bytes();
  if needle.is_empty() || bytes.len() < needle.len() {
    return false;
  }
  let mut i = 0usize;
  while i + needle.len() <= bytes.len() {
    if &bytes[i..i + needle.len()] == needle {
      let mut j = i + needle.len();
      while j < bytes.len() && bytes[j].is_ascii_whitespace() {
        j += 1;
      }
      if j < bytes.len() && bytes[j] == b'(' {
        return true;
      }
    }
    i += 1;
  }
  false
}

fn contains_css_property(haystack: &str, name: &str) -> bool {
  let bytes = haystack.as_bytes();
  let needle = name.as_bytes();
  if needle.is_empty() || bytes.len() < needle.len() {
    return false;
  }
  let mut i = 0usize;
  while i + needle.len() <= bytes.len() {
    if &bytes[i..i + needle.len()] == needle {
      let boundary_ok = i == 0
        || !matches!(
          bytes[i - 1],
          b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'_' | b'-'
        );
      if boundary_ok {
        let mut j = i + needle.len();
        while j < bytes.len() && bytes[j].is_ascii_whitespace() {
          j += 1;
        }
        if j < bytes.len() && bytes[j] == b':' {
          return true;
        }
      }
    }
    i += 1;
  }
  false
}

fn collect_function_args<'a>(haystack: &'a str, name: &str) -> Vec<&'a str> {
  let bytes = haystack.as_bytes();
  let needle = name.as_bytes();
  let mut args: Vec<&'a str> = Vec::new();
  if needle.is_empty() || bytes.len() < needle.len() {
    return args;
  }
  let mut i = 0usize;
  while i + needle.len() <= bytes.len() {
    if &bytes[i..i + needle.len()] == needle {
      let mut j = i + needle.len();
      while j < bytes.len() && bytes[j].is_ascii_whitespace() {
        j += 1;
      }
      if j < bytes.len() && bytes[j] == b'(' {
        let start = j + 1;
        let mut depth = 0usize;
        let mut k = start;
        while k < bytes.len() {
          match bytes[k] {
            b'(' => depth += 1,
            b')' => {
              if depth == 0 {
                break;
              }
              depth -= 1;
            }
            _ => {}
          }
          k += 1;
        }
        args.push(&haystack[start..k]);
        i = if k < bytes.len() { k + 1 } else { k };
        continue;
      }
    }
    i += 1;
  }
  args
}

fn contains_guarded_layer(normalized: &str) -> bool {
  let bytes = normalized.as_bytes();
  let needle = b"@layer";
  let mut i = 0usize;
  while i + needle.len() <= bytes.len() {
    if &bytes[i..i + needle.len()] == needle {
      let mut j = i + needle.len();
      let start = j;
      let mut count = 0usize;
      while j < bytes.len() && count < 256 {
        let b = bytes[j];
        if b == b'{' || b == b';' {
          break;
        }
        j += 1;
        count += 1;
      }
      let prelude = &normalized[start..j];
      let collapsed = prelude.split_whitespace().collect::<Vec<_>>().join(" ");
      if collapsed.contains("mm-guard") {
        return true;
      }
      i = j;
      continue;
    }
    i += 1;
  }
  false
}

fn forbidden_url_reason(arg: &str) -> Option<&'static str> {
  let lower = arg.trim().to_ascii_lowercase();
  const BANNED: &[&str] = &[
    "https:",
    "http:",
    "//",
    "javascript:",
    "vbscript:",
    "file:",
    "data:text/",
    "data:image/svg",
  ];
  for pattern in BANNED {
    if lower.contains(pattern) {
      return Some(pattern);
    }
  }
  None
}

/// 受保护的布局自定义属性：由宿主 theme-host.css 定义并与原生 WebView 几何对齐。
/// 主题插件只能在 `var()` 中只读引用，禁止在任何选择器（含 `:root`）下重新赋值，
/// 也不能作为 manifest Token 键声明（其余 `--wx-*` 已被 `--mm-` 前缀规则拦住）。
const PROTECTED_LAYOUT_CUSTOM_PROPERTIES: &[&str] = &[
  "--wx-rail-w",
  "--wx-list-w",
  "--wx-list-search-pl",
  "--wx-stage-header-pl",
  "--mm-sidebar-w",
  "--mm-topbar-h",
];

/// 返回规范化文本中被重新赋值的第一个受保护布局属性（属性名后跟可选空白与 `:`）。
/// `var(--mm-sidebar-w)` 这类只读引用不会命中，调用方应传入去注释、解码转义后的小写文本。
fn protected_layout_property_assignment(normalized: &str) -> Option<&'static str> {
  PROTECTED_LAYOUT_CUSTOM_PROPERTIES
    .iter()
    .copied()
    .find(|name| contains_css_property(normalized, name))
}

/// 检测 `@property` 注册规则是否指向受保护的布局自定义属性：
/// 匹配 `@property` + 至少一个空白（含换行）+ 受保护变量名 + 非标识符字符边界。
/// 规范化文本已完成去注释、转义解码与小写化，因此注释拆分（`@pro/**/perty`）、
/// 转义（`\@property` / `\70 roperty` / `\2d\2d mm-sidebar-w`）与大写写法都会在此命中。
fn guarded_property_at_rule(normalized: &str) -> Option<&'static str> {
  let bytes = normalized.as_bytes();
  let needle = b"@property";
  if bytes.len() < needle.len() {
    return None;
  }
  let mut i = 0usize;
  while i + needle.len() <= bytes.len() {
    if &bytes[i..i + needle.len()] == needle {
      let mut j = i + needle.len();
      let ws_start = j;
      while j < bytes.len() && bytes[j].is_ascii_whitespace() {
        j += 1;
      }
      if j > ws_start {
        for name in PROTECTED_LAYOUT_CUSTOM_PROPERTIES.iter().copied() {
          let name_bytes = name.as_bytes();
          if j + name_bytes.len() <= bytes.len()
            && &bytes[j..j + name_bytes.len()] == name_bytes
          {
            let k = j + name_bytes.len();
            let boundary_ok = k == bytes.len()
              || !matches!(bytes[k], b'a'..=b'z' | b'0'..=b'9' | b'_' | b'-');
            if boundary_ok {
              return Some(name);
            }
          }
        }
      }
    }
    i += 1;
  }
  None
}

const CSS_BANNED_SUBSTRINGS: &[&str] = &[
  "</style",
  "@import",
  "-moz-binding",
  "javascript:",
  "vbscript:",
];

fn audit_css(css: &str) -> Result<(), String> {
  let normalized = normalize_css_for_audit(css);
  for pattern in CSS_BANNED_SUBSTRINGS {
    if normalized.contains(pattern) {
      return Err(match *pattern {
        "</style" => "CSS 安全校验失败：禁止闭合 style 标签（</style）".to_string(),
        "@import" => "CSS 安全校验失败：禁止使用 @import".to_string(),
        "-moz-binding" => "CSS 安全校验失败：禁止使用 -moz-binding".to_string(),
        "javascript:" => "CSS 安全校验失败：禁止使用 javascript: 协议".to_string(),
        "vbscript:" => "CSS 安全校验失败：禁止使用 vbscript: 协议".to_string(),
        _ => format!("CSS 安全校验失败：包含禁止的语法（{pattern}）"),
      });
    }
  }
  if contains_css_function(&normalized, "expression") {
    return Err("CSS 安全校验失败：禁止使用 expression()".to_string());
  }
  if contains_css_property(&normalized, "behavior") {
    return Err("CSS 安全校验失败：禁止使用 behavior".to_string());
  }
  if let Some(name) = protected_layout_property_assignment(&normalized) {
    return Err(format!(
      "CSS 安全校验失败：禁止覆盖受保护的布局变量（{name}），只能在 var() 中读取"
    ));
  }
  if let Some(name) = guarded_property_at_rule(&normalized) {
    return Err(format!(
      "CSS 安全校验失败：禁止通过 @property 注册受保护的布局变量（{name}）"
    ));
  }
  if contains_guarded_layer(&normalized) {
    return Err("CSS 安全校验失败：禁止向受保护的几何层 @layer mm-guard 注入规则".to_string());
  }
  for arg in collect_function_args(&normalized, "url") {
    if let Some(reason) = forbidden_url_reason(arg) {
      return Err(format!(
        "CSS 安全校验失败：url() 包含禁止的外部或不安全资源（{reason}）"
      ));
    }
  }
  for arg in collect_function_args(&normalized, "image-set") {
    if let Some(reason) = forbidden_url_reason(arg) {
      return Err(format!(
        "CSS 安全校验失败：image-set() 包含禁止的外部或不安全资源（{reason}）"
      ));
    }
  }
  Ok(())
}

fn contains_dangerous_css_syntax(lower: &str, normalized: &str) -> bool {
  if CSS_BANNED_SUBSTRINGS
    .iter()
    .any(|pattern| lower.contains(pattern) || normalized.contains(pattern))
  {
    return true;
  }
  if contains_css_function(lower, "expression") || contains_css_function(normalized, "expression") {
    return true;
  }
  if contains_css_function(lower, "url") || contains_css_function(normalized, "url") {
    return true;
  }
  if contains_css_function(lower, "image-set") || contains_css_function(normalized, "image-set") {
    return true;
  }
  if contains_css_property(lower, "behavior") || contains_css_property(normalized, "behavior") {
    return true;
  }
  if contains_guarded_layer(lower) || contains_guarded_layer(normalized) {
    return true;
  }
  // 只检查规范化文本：注释与转义已被还原，纯注释内的提及不算赋值，避免误杀。
  if protected_layout_property_assignment(normalized).is_some() {
    return true;
  }
  if guarded_property_at_rule(normalized).is_some() {
    return true;
  }
  false
}

fn is_valid_token_key(key: &str) -> bool {
  if key.len() > MAX_TOKEN_KEY_LEN || !key.starts_with("--mm-") {
    return false;
  }
  let rest = &key["--mm-".len()..];
  if rest.is_empty() {
    return false;
  }
  if PROTECTED_LAYOUT_CUSTOM_PROPERTIES.contains(&key) {
    return false;
  }
  rest
    .bytes()
    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

fn sanitize_token_value(raw: &str) -> Option<String> {
  if raw.contains('\r') || raw.contains('\n') {
    return None;
  }
  let trimmed = raw.trim();
  if trimmed.is_empty() || trimmed.chars().count() > MAX_TOKEN_VALUE_CHARS {
    return None;
  }
  if trimmed.chars().any(|c| matches!(c, '{' | '}' | ';')) {
    return None;
  }
  let lower = trimmed.to_ascii_lowercase();
  let normalized = normalize_css_for_audit(trimmed);
  if normalized.contains('{') || normalized.contains('}') || normalized.contains(';') {
    return None;
  }
  if contains_dangerous_css_syntax(&lower, &normalized) {
    return None;
  }
  Some(trimmed.to_string())
}

fn sanitize_tokens(
  raw: &ThemePluginTokenSets,
  warnings: &mut Vec<String>,
) -> ThemePluginTokenSets {
  let mut out = ThemePluginTokenSets::default();
  for (mode, source) in [("light", &raw.light), ("dark", &raw.dark)] {
    let target = if mode == "light" {
      &mut out.light
    } else {
      &mut out.dark
    };
    for (key, value) in source {
      if !is_valid_token_key(key) {
        warnings.push(format!("已忽略非法的主题 Token 键（{mode}）：{key}"));
        continue;
      }
      if let Some(safe_value) = sanitize_token_value(value) {
        target.insert(key.clone(), safe_value);
      } else {
        warnings.push(format!("已忽略不安全的主题 Token 值（{mode}）：{key}"));
      }
    }
  }
  out
}

fn sanitize_modes(raw: &[String], warnings: &mut Vec<String>) -> Vec<String> {
  let mut out: Vec<String> = Vec::new();
  for mode in raw {
    let trimmed = mode.trim();
    if trimmed == "light" || trimmed == "dark" {
      if !out.iter().any(|existing| existing == trimmed) {
        out.push(trimmed.to_owned());
      }
    } else {
      warnings.push(format!("已忽略不支持的主题模式：{mode}"));
    }
  }
  if out.is_empty() {
    out.push("light".to_owned());
    out.push("dark".to_owned());
  }
  out
}

fn sanitize_preview_color(raw: &str) -> Result<String, String> {
  if raw.chars().count() > 256 {
    return Err("预览配色值过长".to_string());
  }
  if raw.contains('\r') || raw.contains('\n') {
    return Err("预览配色不能包含换行".to_string());
  }
  let trimmed = raw.trim();
  if trimmed
    .chars()
    .any(|c| matches!(c, '{' | '}' | ';' | '<' | '>'))
  {
    return Err("预览配色包含危险字符".to_string());
  }
  let lower = trimmed.to_ascii_lowercase();
  let normalized = normalize_css_for_audit(trimmed);
  if contains_dangerous_css_syntax(&lower, &normalized) {
    return Err("预览配色包含危险语法".to_string());
  }
  Ok(trimmed.to_string())
}

fn sanitize_palette(
  palette: &ThemePluginPreviewPalette,
) -> Result<ThemePluginPreviewPalette, String> {
  Ok(ThemePluginPreviewPalette {
    bg: sanitize_preview_color(&palette.bg)?,
    surface: sanitize_preview_color(&palette.surface)?,
    accent: sanitize_preview_color(&palette.accent)?,
    text: sanitize_preview_color(&palette.text)?,
  })
}

fn sanitize_preview(
  raw: Option<&ThemePluginPreview>,
  warnings: &mut Vec<String>,
) -> Option<ThemePluginPreview> {
  let raw = raw?;
  let light = match raw.light.as_ref() {
    Some(palette) => match sanitize_palette(palette) {
      Ok(clean) => Some(clean),
      Err(_) => {
        warnings.push("已忽略不安全的 preview.light 配色".to_string());
        None
      }
    },
    None => None,
  };
  let dark = match raw.dark.as_ref() {
    Some(palette) => match sanitize_palette(palette) {
      Ok(clean) => Some(clean),
      Err(_) => {
        warnings.push("已忽略不安全的 preview.dark 配色".to_string());
        None
      }
    },
    None => None,
  };
  if light.is_none() && dark.is_none() {
    None
  } else {
    Some(ThemePluginPreview { light, dark })
  }
}

fn read_limited_text(path: &Path, max_bytes: u64, label: &str) -> Result<String, String> {
  let meta = fs::symlink_metadata(path).map_err(|err| format!("无法读取{label}：{err}"))?;
  let file_type = meta.file_type();
  if file_type.is_symlink() {
    return Err(format!("{label}不允许符号链接"));
  }
  if !file_type.is_file() {
    return Err(format!("{label}不是普通文件"));
  }
  if meta.len() > max_bytes {
    return Err(format!(
      "{label}超过大小上限（{} KiB）",
      max_bytes / 1024
    ));
  }
  let file = fs::File::open(path).map_err(|err| format!("无法打开{label}：{err}"))?;
  let mut buf = Vec::new();
  let mut limited = file.take(max_bytes + 1);
  limited
    .read_to_end(&mut buf)
    .map_err(|err| format!("读取{label}失败：{err}"))?;
  if buf.len() as u64 > max_bytes {
    return Err(format!(
      "{label}超过大小上限（{} KiB）",
      max_bytes / 1024
    ));
  }
  String::from_utf8(buf).map_err(|_| format!("{label}不是有效的 UTF-8 文本"))
}

fn build_package(
  raw: &RawThemeManifest,
  css: String,
  dir_path: Option<String>,
  initial_warnings: Vec<String>,
) -> Result<ThemePluginPackage, String> {
  if raw.schema_version != SCHEMA_VERSION {
    return Err(format!(
      "不支持的主题插件 schemaVersion：{}（必须为 {}）",
      raw.schema_version, SCHEMA_VERSION
    ));
  }
  validate_plugin_id(&raw.id)?;
  let name = raw.name.trim().to_string();
  if name.is_empty() {
    return Err("主题插件缺少 name".to_string());
  }
  let name_zh = raw
    .name_zh
    .as_deref()
    .map(str::trim)
    .filter(|value| !value.is_empty())
    .map(str::to_owned);
  let description = raw.description.trim().to_string();
  let description_zh = raw
    .description_zh
    .as_deref()
    .map(str::trim)
    .filter(|value| !value.is_empty())
    .map(str::to_owned);
  let version = {
    let trimmed = raw.version.trim();
    if trimmed.is_empty() {
      "1.0.0".to_owned()
    } else {
      trimmed.to_owned()
    }
  };
  let author = raw.author.trim().to_string();
  audit_css(&css)?;
  let mut warnings = initial_warnings;
  let modes = sanitize_modes(&raw.modes, &mut warnings);
  let preview = sanitize_preview(raw.preview.as_ref(), &mut warnings);
  let tokens = sanitize_tokens(&raw.tokens, &mut warnings);
  Ok(ThemePluginPackage {
    schema_version: SCHEMA_VERSION,
    id: raw.id.clone(),
    name,
    name_zh,
    description,
    description_zh,
    version,
    author,
    source: "user".to_owned(),
    modes,
    preview,
    tokens,
    css,
    warnings,
    dir_path,
  })
}

fn load_dir_plugin(dir: &Path) -> Result<ThemePluginPackage, String> {
  let meta = fs::symlink_metadata(dir).map_err(|err| format!("无法读取主题插件目录：{err}"))?;
  if meta.file_type().is_symlink() {
    return Err("主题插件目录不允许符号链接".to_string());
  }
  if !meta.is_dir() {
    return Err("主题插件路径不是目录".to_string());
  }
  let dir_name = dir
    .file_name()
    .and_then(|name| name.to_str())
    .ok_or_else(|| "主题插件目录名不是有效的 UTF-8".to_string())?;
  let manifest_path = dir.join("manifest.json");
  let manifest_text = read_limited_text(&manifest_path, MAX_MANIFEST_BYTES, "manifest.json")?;
  let raw: RawThemeManifest = serde_json::from_str(&manifest_text)
    .map_err(|err| format!("manifest.json 解析失败：{err}"))?;
  if raw.schema_version != SCHEMA_VERSION {
    return Err(format!(
      "不支持的主题插件 schemaVersion：{}（必须为 {}）",
      raw.schema_version, SCHEMA_VERSION
    ));
  }
  validate_plugin_id(&raw.id)?;
  if raw.id != dir_name {
    return Err(format!(
      "manifest.id（{}）与插件目录名（{}）不一致",
      raw.id, dir_name
    ));
  }
  let css = if let Some(css_file) = raw.css_file.as_deref() {
    validate_css_file_name(css_file)?;
    let css_path = dir.join(css_file);
    read_limited_text(
      &css_path,
      MAX_CSS_BYTES,
      &format!("CSS 文件 {css_file}"),
    )?
  } else {
    let default_path = dir.join("theme.css");
    match fs::symlink_metadata(&default_path) {
      Ok(meta) => {
        if meta.file_type().is_symlink() {
          return Err("CSS 文件不允许符号链接".to_string());
        }
        if !meta.is_file() {
          return Err("theme.css 不是普通文件".to_string());
        }
        read_limited_text(&default_path, MAX_CSS_BYTES, "theme.css")?
      }
      Err(err) if err.kind() == ErrorKind::NotFound => raw.css.clone().unwrap_or_default(),
      Err(err) => return Err(format!("无法读取 theme.css：{err}")),
    }
  };
  let dir_path = Some(path_to_string(dir));
  build_package(&raw, css, dir_path, Vec::new())
}

fn load_single_file_plugin(file: &Path) -> Result<ThemePluginPackage, String> {
  let file_name = file
    .file_name()
    .and_then(|name| name.to_str())
    .ok_or_else(|| "主题插件文件名不是有效的 UTF-8".to_string())?;
  let id_from_name = file_name
    .strip_suffix(".theme.json")
    .ok_or_else(|| "主题插件文件名必须以 .theme.json 结尾".to_string())?;
  let text = read_limited_text(file, MAX_SINGLE_FILE_BYTES, "主题插件文件")?;
  let raw: RawThemeManifest = serde_json::from_str(&text)
    .map_err(|err| format!("主题插件 JSON 解析失败：{err}"))?;
  if let Some(css_file) = raw.css_file.as_deref() {
    if !css_file.trim().is_empty() {
      return Err("单文件主题插件不支持 cssFile 字段，请使用内联 css".to_string());
    }
  }
  validate_plugin_id(&raw.id)?;
  if raw.id != id_from_name {
    return Err(format!(
      "manifest.id（{}）与插件文件名（{}）不一致",
      raw.id, id_from_name
    ));
  }
  let css = raw.css.clone().unwrap_or_default();
  build_package(&raw, css, None, Vec::new())
}

pub fn list_theme_plugins(app_data_dir: &Path) -> ThemePluginListResult {
  let dir = themes_dir(app_data_dir);
  let themes_dir_str = path_to_string(&dir);
  let mut plugins: Vec<ThemePluginPackage> = Vec::new();
  let mut errors: Vec<ThemePluginLoadError> = Vec::new();

  match fs::symlink_metadata(&dir) {
    Ok(meta) => {
      if meta.file_type().is_symlink() {
        errors.push(ThemePluginLoadError {
          id: String::new(),
          path: themes_dir_str.clone(),
          error: "主题目录不允许符号链接".to_string(),
        });
        return ThemePluginListResult {
          themes_dir: themes_dir_str,
          plugins,
          errors,
        };
      }
      if !meta.is_dir() {
        errors.push(ThemePluginLoadError {
          id: String::new(),
          path: themes_dir_str.clone(),
          error: "主题目录路径不是目录".to_string(),
        });
        return ThemePluginListResult {
          themes_dir: themes_dir_str,
          plugins,
          errors,
        };
      }
    }
    Err(err) if err.kind() == ErrorKind::NotFound => {
      return ThemePluginListResult {
        themes_dir: themes_dir_str,
        plugins,
        errors,
      };
    }
    Err(err) => {
      errors.push(ThemePluginLoadError {
        id: String::new(),
        path: themes_dir_str.clone(),
        error: format!("无法读取主题目录：{err}"),
      });
      return ThemePluginListResult {
        themes_dir: themes_dir_str,
        plugins,
        errors,
      };
    }
  }

  let read_dir = match fs::read_dir(&dir) {
    Ok(entries) => entries,
    Err(err) => {
      errors.push(ThemePluginLoadError {
        id: String::new(),
        path: themes_dir_str.clone(),
        error: format!("无法枚举主题目录：{err}"),
      });
      return ThemePluginListResult {
        themes_dir: themes_dir_str,
        plugins,
        errors,
      };
    }
  };

  let mut entries: Vec<fs::DirEntry> = read_dir.filter_map(Result::ok).collect();
  entries.sort_by_key(|entry| entry.file_name());

  let mut seen_ids: BTreeSet<String> = BTreeSet::new();
  for entry in entries {
    let path = entry.path();
    let file_name = entry.file_name();
    let Some(name) = file_name.to_str() else {
      errors.push(ThemePluginLoadError {
        id: String::new(),
        path: path_to_string(&path),
        error: "主题插件文件名不是有效的 UTF-8".to_string(),
      });
      continue;
    };
    if name.starts_with('.') {
      continue;
    }
    let meta = match fs::symlink_metadata(&path) {
      Ok(meta) => meta,
      Err(err) => {
        errors.push(ThemePluginLoadError {
          id: name.to_owned(),
          path: path_to_string(&path),
          error: format!("无法读取主题插件条目：{err}"),
        });
        continue;
      }
    };
    if meta.file_type().is_symlink() {
      let id_guess = name.strip_suffix(".theme.json").unwrap_or(name).to_string();
      errors.push(ThemePluginLoadError {
        id: id_guess,
        path: path_to_string(&path),
        error: "主题插件条目不允许符号链接".to_string(),
      });
      continue;
    }
    if meta.is_dir() {
      match load_dir_plugin(&path) {
        Ok(package) => {
          if seen_ids.insert(package.id.clone()) {
            plugins.push(package);
          } else {
            errors.push(ThemePluginLoadError {
              id: package.id,
              path: path_to_string(&path),
              error: "存在重复的主题插件 ID".to_string(),
            });
          }
        }
        Err(error) => errors.push(ThemePluginLoadError {
          id: name.to_owned(),
          path: path_to_string(&path),
          error,
        }),
      }
    } else if meta.is_file() {
      if let Some(stripped) = name.strip_suffix(".theme.json") {
        match load_single_file_plugin(&path) {
          Ok(package) => {
            if seen_ids.insert(package.id.clone()) {
              plugins.push(package);
            } else {
              errors.push(ThemePluginLoadError {
                id: package.id,
                path: path_to_string(&path),
                error: "存在重复的主题插件 ID".to_string(),
              });
            }
          }
          Err(error) => errors.push(ThemePluginLoadError {
            id: stripped.to_owned(),
            path: path_to_string(&path),
            error,
          }),
        }
      }
    }
  }

  plugins.sort_by(|left, right| left.id.cmp(&right.id));
  errors.sort_by(|left, right| {
    left
      .id
      .cmp(&right.id)
      .then_with(|| left.path.cmp(&right.path))
  });
  ThemePluginListResult {
    themes_dir: themes_dir_str,
    plugins,
    errors,
  }
}

fn ensure_themes_dir(app_data_dir: &Path) -> Result<PathBuf, String> {
  let dir = themes_dir(app_data_dir);
  match fs::symlink_metadata(&dir) {
    Ok(meta) => {
      if meta.file_type().is_symlink() {
        return Err("主题目录不允许符号链接".to_string());
      }
      if !meta.is_dir() {
        return Err("主题目录路径不是目录".to_string());
      }
    }
    Err(err) if err.kind() == ErrorKind::NotFound => {
      fs::create_dir_all(&dir).map_err(|err| format!("无法创建主题目录：{err}"))?;
      let meta = fs::symlink_metadata(&dir)
        .map_err(|err| format!("无法检查主题目录：{err}"))?;
      if meta.file_type().is_symlink() || !meta.is_dir() {
        return Err("主题目录路径不是安全的目录".to_string());
      }
    }
    Err(err) => return Err(format!("无法检查主题目录：{err}")),
  }
  Ok(dir)
}

fn ensure_themes_readme(dir: &Path) -> Result<(), String> {
  let readme_path = dir.join("README.txt");
  match fs::symlink_metadata(&readme_path) {
    Ok(meta) => {
      if meta.file_type().is_symlink() {
        return Err("主题目录 README.txt 不允许符号链接".to_string());
      }
      if !meta.is_file() {
        return Err("主题目录 README.txt 不是普通文件".to_string());
      }
    }
    Err(err) if err.kind() == ErrorKind::NotFound => {
      fs::write(&readme_path, THEMES_README)
        .map_err(|err| format!("无法写入主题目录说明：{err}"))?;
    }
    Err(err) => return Err(format!("无法检查主题目录说明：{err}")),
  }
  Ok(())
}

fn path_exists_any(path: &Path) -> Result<bool, String> {
  match fs::symlink_metadata(path) {
    Ok(_) => Ok(true),
    Err(err) if err.kind() == ErrorKind::NotFound => Ok(false),
    Err(err) => Err(format!("无法检查路径 {}：{err}", path_to_string(path))),
  }
}

fn manifest_from_package(package: &ThemePluginPackage) -> Result<String, String> {
  let manifest = ManifestWrite {
    schema_version: SCHEMA_VERSION,
    id: &package.id,
    name: &package.name,
    name_zh: package.name_zh.as_deref(),
    description: &package.description,
    description_zh: package.description_zh.as_deref(),
    version: &package.version,
    author: &package.author,
    modes: &package.modes,
    preview: package.preview.as_ref(),
    tokens: &package.tokens,
    css_file: if package.css.is_empty() {
      None
    } else {
      Some("theme.css")
    },
  };
  let text = serde_json::to_string_pretty(&manifest)
    .map_err(|err| format!("无法序列化主题插件 manifest：{err}"))?;
  if text.len() as u64 > MAX_MANIFEST_BYTES {
    return Err("主题插件 manifest.json 超过 64 KiB 上限".to_string());
  }
  Ok(text)
}

pub fn import_theme_plugin(
  app_data_dir: &Path,
  manifest_json: &str,
  custom_css: Option<&str>,
) -> Result<ThemePluginPackage, String> {
  if manifest_json.len() > MAX_IMPORT_MANIFEST_BYTES {
    return Err("主题插件 manifest JSON 超过 256 KiB 上限".to_string());
  }
  if let Some(value) = custom_css {
    if value.len() > MAX_CSS_BYTES as usize {
      return Err("主题插件 custom_css 超过 256 KiB 上限".to_string());
    }
  }
  let raw: RawThemeManifest = serde_json::from_str(manifest_json)
    .map_err(|err| format!("主题插件 manifest JSON 解析失败：{err}"))?;
  let explicit_css = custom_css.map(str::trim).filter(|value| !value.is_empty());
  let inline_css = raw
    .css
    .as_deref()
    .map(str::trim)
    .filter(|value| !value.is_empty());
  let css_file_declared = raw
    .css_file
    .as_deref()
    .map(str::trim)
    .filter(|value| !value.is_empty());
  if let Some(css_file) = raw.css_file.as_deref() {
    if css_file.trim().is_empty() {
      return Err("manifest cssFile 不能为空".to_string());
    }
    validate_css_file_name(css_file)?;
  }
  if explicit_css.is_none() && inline_css.is_none() && css_file_declared.is_some() {
    return Err(
      "该 manifest.json 引用了外部样式文件，单文件导入无法附带目录中的 CSS；请将整个插件文件夹放入主题目录后点击「重新加载」，或使用内联 css 的 .theme.json 单文件导入"
        .to_string(),
    );
  }
  let css = match custom_css {
    Some(value) => value.to_string(),
    None => raw.css.clone().unwrap_or_default(),
  };
  if css.len() > MAX_CSS_BYTES as usize {
    return Err("主题插件 CSS 超过 256 KiB 上限".to_string());
  }
  let built = build_package(&raw, css, None, Vec::new())?;
  let manifest_text = manifest_from_package(&built)?;
  let themes = ensure_themes_dir(app_data_dir)?;
  let plugin_dir = themes.join(&built.id);
  let single_path = themes.join(format!("{}.theme.json", built.id));
  if path_exists_any(&plugin_dir)? || path_exists_any(&single_path)? {
    return Err(format!("主题插件已存在：{}", built.id));
  }
  fs::create_dir(&plugin_dir).map_err(|err| {
    if err.kind() == ErrorKind::AlreadyExists {
      format!("主题插件已存在：{}", built.id)
    } else {
      format!("无法创建主题插件目录：{err}")
    }
  })?;

  let write_result = (|| -> Result<ThemePluginPackage, String> {
    fs::write(plugin_dir.join("manifest.json"), manifest_text.as_bytes())
      .map_err(|err| format!("写入 manifest.json 失败：{err}"))?;
    if !built.css.is_empty() {
      fs::write(plugin_dir.join("theme.css"), built.css.as_bytes())
        .map_err(|err| format!("写入 theme.css 失败：{err}"))?;
    }
    let mut loaded = load_dir_plugin(&plugin_dir)?;
    let mut merged_warnings = built.warnings.clone();
    for warning in loaded.warnings.drain(..) {
      if !merged_warnings.contains(&warning) {
        merged_warnings.push(warning);
      }
    }
    loaded.warnings = merged_warnings;
    Ok(loaded)
  })();

  if write_result.is_err() {
    let _ = fs::remove_dir_all(&plugin_dir);
  }
  write_result
}

pub fn delete_theme_plugin(app_data_dir: &Path, plugin_id: &str) -> Result<(), String> {
  validate_plugin_id(plugin_id)?;
  let dir = themes_dir(app_data_dir);
  match fs::symlink_metadata(&dir) {
    Ok(meta) => {
      if meta.file_type().is_symlink() {
        return Err("主题目录不允许符号链接".to_string());
      }
      if !meta.is_dir() {
        return Err("主题目录路径不是目录".to_string());
      }
    }
    Err(err) if err.kind() == ErrorKind::NotFound => {
      return Err(format!("主题插件不存在：{plugin_id}"));
    }
    Err(err) => return Err(format!("无法检查主题目录：{err}")),
  }
  let dir_plugin = dir.join(plugin_id);
  let file_plugin = dir.join(format!("{plugin_id}.theme.json"));
  let mut removed_any = false;
  for path in [dir_plugin, file_plugin] {
    match fs::symlink_metadata(&path) {
      Ok(meta) => {
        if meta.file_type().is_symlink() {
          return Err(format!("拒绝删除符号链接：{}", path_to_string(&path)));
        }
        if meta.is_dir() {
          let manifest_path = path.join("manifest.json");
          let manifest_meta = match fs::symlink_metadata(&manifest_path) {
            Ok(meta) => meta,
            Err(err) if err.kind() == ErrorKind::NotFound => {
              return Err(format!(
                "拒绝删除：目录 {} 缺少 manifest.json，不是有效的主题插件",
                path_to_string(&path)
              ));
            }
            Err(err) => return Err(format!("无法检查主题插件 manifest.json：{err}")),
          };
          if manifest_meta.file_type().is_symlink() {
            return Err(format!(
              "拒绝删除：{} 中的 manifest.json 为符号链接",
              path_to_string(&path)
            ));
          }
          if !manifest_meta.is_file() {
            return Err(format!(
              "拒绝删除：{} 中的 manifest.json 不是普通文件",
              path_to_string(&path)
            ));
          }
          fs::remove_dir_all(&path).map_err(|err| format!("删除主题插件目录失败：{err}"))?;
        } else {
          fs::remove_file(&path).map_err(|err| format!("删除主题插件文件失败：{err}"))?;
        }
        removed_any = true;
      }
      Err(err) if err.kind() == ErrorKind::NotFound => {}
      Err(err) => return Err(format!("无法检查主题插件路径：{err}")),
    }
  }
  if !removed_any {
    return Err(format!("主题插件不存在：{plugin_id}"));
  }
  Ok(())
}

pub fn open_themes_dir(app_data_dir: &Path) -> Result<String, String> {
  let dir = ensure_themes_dir(app_data_dir)?;
  ensure_themes_readme(&dir)?;
  #[cfg(desktop)]
  {
    let dir_str = path_to_string(&dir);
    open::that_detached(&dir).map_err(|err| format!("打开主题目录失败：{err}"))?;
    Ok(dir_str)
  }
  #[cfg(not(desktop))]
  {
    let _ = dir;
    Err("移动端暂不支持直接打开本地目录".to_string())
  }
}

fn sample_manifest(id: &str) -> serde_json::Value {
  serde_json::json!({
    "_comment": "可直接编辑本文件与 theme.css，保存后在设置中重新加载主题插件即可热更新。",
    "_commentTokens": "tokens 中的键必须以 --mm- 开头，值不能包含分号、花括号、url() 或换行等危险语法；--mm-sidebar-w / --mm-topbar-h 等布局变量为宿主保留，不能作为 Token 声明。",
    "schemaVersion": SCHEMA_VERSION,
    "id": id,
    "name": "My Retro Custom",
    "nameZh": "我的复古自定义主题",
    "description": "A gentle retro sample theme with editable tokens and fine border tuning.",
    "descriptionZh": "温和复古风格的示例主题，包含可编辑 Token 与精细边框微调。",
    "version": "0.1.0",
    "author": "You",
    "modes": ["light", "dark"],
    "preview": {
      "light": {
        "bg": "#f4efe6",
        "surface": "#fbf7ef",
        "accent": "#9b6b43",
        "text": "#3a2f27"
      },
      "dark": {
        "bg": "#211c18",
        "surface": "#2c2520",
        "accent": "#d3a878",
        "text": "#f0e6da"
      }
    },
    "tokens": {
      "light": {
        "--mm-bg": "#f4efe6",
        "--mm-surface": "#fbf7ef",
        "--mm-accent": "#9b6b43",
        "--mm-text": "#3a2f27",
        "--mm-border-subtle": "rgba(122, 98, 76, 0.24)",
        "--mm-radius-sm": "8px"
      },
      "dark": {
        "--mm-bg": "#211c18",
        "--mm-surface": "#2c2520",
        "--mm-accent": "#d3a878",
        "--mm-text": "#f0e6da",
        "--mm-border-subtle": "rgba(211, 168, 120, 0.22)",
        "--mm-radius-sm": "8px"
      }
    },
    "cssFile": "theme.css"
  })
}

pub fn create_sample_theme_plugin(app_data_dir: &Path) -> Result<ThemePluginPackage, String> {
  let dir = ensure_themes_dir(app_data_dir)?;
  let mut created: Option<(String, PathBuf)> = None;
  for attempt in 1..=SAMPLE_THEME_MAX_ATTEMPTS {
    let id = if attempt == 1 {
      SAMPLE_THEME_BASE_ID.to_owned()
    } else {
      format!("{SAMPLE_THEME_BASE_ID}-{attempt}")
    };
    let plugin_dir = dir.join(&id);
    let single_path = dir.join(format!("{id}.theme.json"));
    if path_exists_any(&plugin_dir)? || path_exists_any(&single_path)? {
      continue;
    }
    match fs::create_dir(&plugin_dir) {
      Ok(()) => {
        created = Some((id, plugin_dir));
        break;
      }
      Err(err) if err.kind() == ErrorKind::AlreadyExists => continue,
      Err(err) => return Err(format!("无法创建示例主题目录：{err}")),
    }
  }
  let Some((id, plugin_dir)) = created else {
    return Err("已存在 50 个示例主题插件，请先清理后再试".to_string());
  };
  let manifest_text = serde_json::to_string_pretty(&sample_manifest(&id))
    .map_err(|err| format!("无法序列化示例主题 manifest：{err}"))?;
  let result = (|| -> Result<ThemePluginPackage, String> {
    fs::write(plugin_dir.join("manifest.json"), manifest_text.as_bytes())
      .map_err(|err| format!("写入示例 manifest.json 失败：{err}"))?;
    fs::write(plugin_dir.join("theme.css"), SAMPLE_THEME_CSS.as_bytes())
      .map_err(|err| format!("写入示例 theme.css 失败：{err}"))?;
    load_dir_plugin(&plugin_dir)
  })();
  if result.is_err() {
    let _ = fs::remove_dir_all(&plugin_dir);
  }
  result
}

#[cfg(test)]
mod tests {
  use super::*;

  struct TempDir {
    path: PathBuf,
  }

  impl TempDir {
    fn new() -> Self {
      let path = std::env::temp_dir().join(format!(
        "multi-muse-theme-plugins-test-{}",
        uuid::Uuid::new_v4().simple()
      ));
      let _ = fs::remove_dir_all(&path);
      fs::create_dir_all(&path).expect("create temp dir");
      Self { path }
    }

    fn path(&self) -> &Path {
      &self.path
    }

    fn themes(&self) -> PathBuf {
      themes_dir(&self.path)
    }
  }

  impl Drop for TempDir {
    fn drop(&mut self) {
      let _ = fs::remove_dir_all(&self.path);
    }
  }

  fn write_file(path: &Path, content: &str) {
    if let Some(parent) = path.parent() {
      fs::create_dir_all(parent).expect("create parent dirs");
    }
    fs::write(path, content).expect("write test file");
  }

  fn write_dir_plugin(themes: &Path, id: &str, manifest: serde_json::Value, css: Option<&str>) {
    let dir = themes.join(id);
    fs::create_dir_all(&dir).expect("create plugin dir");
    write_file(&dir.join("manifest.json"), &manifest.to_string());
    if let Some(css) = css {
      write_file(&dir.join("theme.css"), css);
    }
  }

  #[test]
  fn loads_directory_and_single_file_plugins_sorted_by_id() {
    let tmp = TempDir::new();
    let themes = tmp.themes();
    fs::create_dir_all(&themes).expect("create themes dir");

    write_dir_plugin(
      &themes,
      "zeta-dir",
      serde_json::json!({
        "schemaVersion": 1,
        "id": "zeta-dir",
        "name": "Zeta Dir",
        "nameZh": "目录主题",
        "description": "directory plugin",
        "descriptionZh": "目录插件",
        "version": "1.2.0",
        "author": "tester",
        "modes": ["dark", "dark", "light", "weird"],
        "preview": {
          "light": {
            "bg": "#f4efe6",
            "surface": "#fbf7ef",
            "accent": "#9b6b43",
            "text": "#3a2f27"
          }
        },
        "tokens": {
          "light": { "--mm-accent": "#123456" },
          "dark": { "--mm-bg": "#101010" }
        }
      }),
      Some(".zeta { color: var(--mm-accent); }"),
    );

    write_file(
      &themes.join("alpha-single.theme.json"),
      &serde_json::json!({
        "schemaVersion": 1,
        "id": "alpha-single",
        "name": "Alpha Single",
        "description": "single plugin",
        "version": "0.5.0",
        "author": "tester",
        "css": ".alpha { border: 1px solid #fff; }",
        "tokens": { "dark": { "--mm-bg": "#000000" } }
      })
      .to_string(),
    );

    // Non-plugin files must be ignored without errors.
    write_file(&themes.join("README.txt"), "notes");

    let result = list_theme_plugins(tmp.path());
    assert!(result.errors.is_empty(), "unexpected errors: {:?}", result.errors);
    assert_eq!(result.themes_dir, path_to_string(&themes));
    let ids: Vec<&str> = result.plugins.iter().map(|pkg| pkg.id.as_str()).collect();
    assert_eq!(ids, vec!["alpha-single", "zeta-dir"]);

    let alpha = &result.plugins[0];
    assert_eq!(alpha.source, "user");
    assert_eq!(alpha.modes, vec!["light", "dark"]);
    assert_eq!(alpha.dir_path, None);
    assert_eq!(alpha.css, ".alpha { border: 1px solid #fff; }");
    assert_eq!(
      alpha.tokens.dark.get("--mm-bg").map(String::as_str),
      Some("#000000")
    );
    assert!(alpha.preview.is_none());

    let zeta = &result.plugins[1];
    assert_eq!(zeta.source, "user");
    assert_eq!(zeta.modes, vec!["dark", "light"]);
    assert_eq!(zeta.name_zh.as_deref(), Some("目录主题"));
    assert_eq!(zeta.description_zh.as_deref(), Some("目录插件"));
    assert_eq!(zeta.dir_path.as_deref(), Some(path_to_string(&themes.join("zeta-dir")).as_str()));
    assert_eq!(
      zeta.tokens.light.get("--mm-accent").map(String::as_str),
      Some("#123456")
    );
    assert_eq!(
      zeta.preview
        .as_ref()
        .and_then(|preview| preview.light.as_ref())
        .map(|palette| palette.accent.as_str()),
      Some("#9b6b43")
    );
    assert!(zeta.warnings.iter().any(|warning| warning.contains("weird")));

    let serialized = serde_json::to_value(zeta).expect("serialize package");
    let object = serialized.as_object().expect("package object");
    for key in [
      "schemaVersion",
      "nameZh",
      "descriptionZh",
      "dirPath",
      "tokens",
      "preview",
    ] {
      assert!(object.contains_key(key), "missing camelCase key: {key}");
    }
  }

  #[test]
  fn rejects_builtin_and_invalid_plugin_ids() {
    for builtin in BUILTIN_THEME_IDS {
      assert!(validate_plugin_id(builtin).is_err());
    }
    assert!(validate_plugin_id("ok-theme_1").is_ok());
    assert!(validate_plugin_id("a").is_ok());
    assert!(validate_plugin_id(&format!("a{}", "b".repeat(47))).is_ok());
    assert!(validate_plugin_id(&format!("a{}", "b".repeat(48))).is_err());
    for bad in [
      "",
      "-bad",
      "Bad",
      "has space",
      "dot.bad",
      "slash/bad",
      "../evil",
      "theme.json",
    ] {
      assert!(validate_plugin_id(bad).is_err(), "expected invalid id: {bad}");
    }

    let tmp = TempDir::new();
    let themes = tmp.themes();
    fs::create_dir_all(&themes).expect("create themes dir");
    for builtin in BUILTIN_THEME_IDS {
      write_file(
        &themes.join(format!("{builtin}.theme.json")),
        &serde_json::json!({
          "schemaVersion": 1,
          "id": builtin,
          "name": builtin,
          "css": ".ok { color: red; }"
        })
        .to_string(),
      );
    }
    // Invalid id in a single-file plugin.
    write_file(
      &themes.join("Bad.theme.json"),
      &serde_json::json!({
        "schemaVersion": 1,
        "id": "Bad",
        "name": "Bad",
        "css": ".ok { color: red; }"
      })
      .to_string(),
    );
    // Directory name / manifest id mismatch.
    write_dir_plugin(
      &themes,
      "mismatch-dir",
      serde_json::json!({
        "schemaVersion": 1,
        "id": "other-id",
        "name": "Mismatch"
      }),
      Some(".ok { color: red; }"),
    );
    // Single-file name / manifest id mismatch.
    write_file(
      &themes.join("mismatch-file.theme.json"),
      &serde_json::json!({
        "schemaVersion": 1,
        "id": "another-id",
        "name": "Mismatch File",
        "css": ".ok { color: red; }"
      })
      .to_string(),
    );

    let result = list_theme_plugins(tmp.path());
    assert!(result.plugins.is_empty(), "plugins: {:?}", result.plugins);
    for builtin in BUILTIN_THEME_IDS {
      assert!(
        result
          .errors
          .iter()
          .any(|err| err.id == *builtin && err.error.contains("内置")),
        "missing builtin error for {builtin}: {:?}",
        result.errors
      );
      let manifest = serde_json::json!({
        "schemaVersion": 1,
        "id": builtin,
        "name": builtin,
        "css": ".ok { color: red; }"
      })
      .to_string();
      assert!(import_theme_plugin(tmp.path(), &manifest, None).is_err());
      assert!(delete_theme_plugin(tmp.path(), builtin).is_err());
    }
    assert!(result.errors.iter().any(|err| err.id == "Bad"));
    assert!(result.errors.iter().any(|err| err.id == "mismatch-dir"));
    assert!(result.errors.iter().any(|err| err.id == "mismatch-file"));
  }

  #[test]
  fn rejects_css_path_traversal_and_bad_css_filenames() {
    let tmp = TempDir::new();
    let themes = tmp.themes();
    fs::create_dir_all(&themes).expect("create themes dir");
    write_file(&themes.join("x.css"), ".outside { color: red; }");

    let cases = [
      ("trav-dotdot", "../x.css"),
      ("trav-slash", "sub/theme.css"),
      ("trav-backslash", "sub\\theme.css"),
      ("trav-drive", "C:theme.css"),
      ("trav-colon", "theme:css.css"),
      ("trav-nested", "..\\..\\x.css"),
    ];
    for (id, css_file) in cases {
      write_dir_plugin(
        &themes,
        id,
        serde_json::json!({
          "schemaVersion": 1,
          "id": id,
          "name": id,
          "cssFile": css_file
        }),
        None,
      );
    }

    let result = list_theme_plugins(tmp.path());
    assert!(result.plugins.is_empty(), "plugins: {:?}", result.plugins);
    assert_eq!(result.errors.len(), cases.len());
    for (id, _) in cases {
      assert!(
        result.errors.iter().any(|err| err.id == id),
        "missing traversal error for {id}: {:?}",
        result.errors
      );
    }

    for bad in [
      "",
      "..",
      "a/b.css",
      "a\\b.css",
      "../x.css",
      "C:theme.css",
      "theme.css ",
      " theme.css",
      "theme\0.css",
    ] {
      assert!(validate_css_file_name(bad).is_err(), "expected invalid css file: {bad}");
    }
    assert!(validate_css_file_name("theme.css").is_ok());
    assert!(validate_css_file_name("custom-retro.css").is_ok());
  }

  #[cfg(unix)]
  #[test]
  fn rejects_symlinks_in_plugins() {
    use std::os::unix::fs::symlink;

    let tmp = TempDir::new();
    let themes = tmp.themes();
    fs::create_dir_all(&themes).expect("create themes dir");

    let outside = tmp.path().join("outside");
    fs::create_dir_all(&outside).expect("create outside dir");
    write_file(
      &outside.join("manifest.json"),
      &serde_json::json!({
        "schemaVersion": 1,
        "id": "link-dir",
        "name": "Link Dir"
      })
      .to_string(),
    );
    symlink(&outside, themes.join("link-dir")).expect("symlink plugin dir");

    let css_plugin = themes.join("link-css");
    fs::create_dir_all(&css_plugin).expect("create css plugin dir");
    write_file(
      &css_plugin.join("manifest.json"),
      &serde_json::json!({
        "schemaVersion": 1,
        "id": "link-css",
        "name": "Link CSS"
      })
      .to_string(),
    );
    let target_css = tmp.path().join("target.css");
    write_file(&target_css, ".ok { color: red; }");
    symlink(&target_css, css_plugin.join("theme.css")).expect("symlink theme.css");

    let manifest_plugin = themes.join("link-manifest");
    fs::create_dir_all(&manifest_plugin).expect("create manifest plugin dir");
    let target_manifest = tmp.path().join("target-manifest.json");
    write_file(
      &target_manifest,
      &serde_json::json!({
        "schemaVersion": 1,
        "id": "link-manifest",
        "name": "Link Manifest"
      })
      .to_string(),
    );
    symlink(&target_manifest, manifest_plugin.join("manifest.json")).expect("symlink manifest");

    let target_single = tmp.path().join("real.theme.json");
    write_file(
      &target_single,
      &serde_json::json!({
        "schemaVersion": 1,
        "id": "link-single",
        "name": "Link Single",
        "css": ".ok { color: red; }"
      })
      .to_string(),
    );
    symlink(&target_single, themes.join("link-single.theme.json")).expect("symlink single file");

    let result = list_theme_plugins(tmp.path());
    assert!(result.plugins.is_empty(), "plugins: {:?}", result.plugins);
    for id in ["link-dir", "link-css", "link-manifest", "link-single"] {
      assert!(
        result
          .errors
          .iter()
          .any(|err| err.id == id && err.error.contains("符号链接")),
        "missing symlink error for {id}: {:?}",
        result.errors
      );
    }
  }

  #[test]
  fn blocks_dangerous_css_patterns() {
    let dangerous = [
      ("close style", ".a{color:red}</style><script>alert(1)</script>"),
      ("mixed case close style", ".a{color:red}</StYlE>"),
      ("import", "@import url(\"https://evil.example/a.css\");"),
      ("comment split import", "@im/**/port url(\"https://evil.example/a.css\");"),
      ("escaped import", r"@\69mport url(https://evil.example/a.css);"),
      ("remote https url", ".a{background:url(https://evil.example/x.png)}"),
      ("remote http url", ".a{background:url(http://evil.example/x.png)}"),
      ("protocol relative url", ".a{background:url(//evil.example/x.png)}"),
      ("javascript url", ".a{background:url(javascript:alert(1))}"),
      ("file url", ".a{background:url(file:///etc/passwd)}"),
      ("data text url", ".a{background:url(data:text/html,<script>alert(1)</script>)}"),
      ("data svg url", ".a{background:url(data:image/svg+xml,<svg></svg>)}"),
      ("escaped url scheme", r".a{background:url(\68 ttps://evil.example/x.png)}"),
      ("comment split url scheme", ".a{background:url(ht/**/tps://evil.example/x.png)}"),
      ("expression", ".a{width:expression(alert(1))}"),
      ("behavior", ".a{behavior:url(#default#time2)}"),
      ("moz binding", ".a{-moz-binding:url(https://evil.example/x.xml)}"),
      ("uppercase import", "/* c */ .a{} @ImPoRt url(https://evil.example/a.css);"),
    ];
    for (label, css) in dangerous {
      assert!(audit_css(css).is_err(), "expected blocked: {label}: {css}");
    }

    let safe_css = ":root{--mm-x:#fff}.a{background:linear-gradient(#fff,#000);border:1px solid var(--mm-accent);}";
    assert!(audit_css(safe_css).is_ok());
    assert!(audit_css("/* 注释 */ .a { content: \"safe\"; padding: 8px; }").is_ok());

    // Loading a plugin with dangerous CSS must fail and be reported as an error.
    let tmp = TempDir::new();
    write_dir_plugin(
      &tmp.themes(),
      "evil-css",
      serde_json::json!({
        "schemaVersion": 1,
        "id": "evil-css",
        "name": "Evil CSS"
      }),
      Some("@im/**/port url(https://evil.example/a.css);"),
    );
    let result = list_theme_plugins(tmp.path());
    assert!(result.plugins.is_empty());
    assert!(result
      .errors
      .iter()
      .any(|err| err.id == "evil-css" && err.error.contains("CSS")));

    // Importing dangerous CSS must be rejected too.
    let manifest = serde_json::json!({
      "schemaVersion": 1,
      "id": "evil-import",
      "name": "Evil Import",
      "css": ".a{width:expression(alert(1))}"
    })
    .to_string();
    assert!(import_theme_plugin(tmp.path(), &manifest, None).is_err());
  }

  #[test]
  fn sanitizes_tokens_and_blocks_injection() {
    assert!(is_valid_token_key("--mm-good"));
    assert!(is_valid_token_key("--mm-a1-b2"));
    assert!(is_valid_token_key(&format!("--mm-{}", "a".repeat(59))));
    assert!(!is_valid_token_key(&format!("--mm-{}", "a".repeat(60))));
    assert!(!is_valid_token_key("--other"));
    assert!(!is_valid_token_key("--mm-"));
    assert!(!is_valid_token_key("--mm-Bad"));
    assert!(!is_valid_token_key("--mm-bad.value"));

    for bad_value in [
      "#fff; background:red",
      "red } body { color: red",
      "</style>",
      "@import url(x)",
      "url(https://evil.example/x.png)",
      "url (data:image/svg+xml,<svg>)",
      "expression(alert(1))",
      "Behavior: url(x.htc)",
      "-moz-binding: url(x.xml)",
      "javascript:alert(1)",
      "red\n{ color: red }",
      "red\r",
      &"a".repeat(257),
    ] {
      assert!(
        sanitize_token_value(bad_value).is_none(),
        "expected blocked token value: {bad_value}"
      );
    }
    for good_value in [
      "#f4efe6",
      "rgba(122, 98, 76, 0.24)",
      "linear-gradient(180deg, #fff, #000)",
      "8px",
    ] {
      assert!(
        sanitize_token_value(good_value).is_some(),
        "expected valid token value: {good_value}"
      );
    }

    let tmp = TempDir::new();
    write_dir_plugin(
      &tmp.themes(),
      "token-theme",
      serde_json::json!({
        "schemaVersion": 1,
        "id": "token-theme",
        "name": "Token Theme",
        "tokens": {
          "light": {
            "--mm-good": "#ffffff",
            "--other": "#000000",
            "--mm-inject": "red; background: url(https://evil.example/x.png)",
            "--mm-brace": "red } body { color: red",
            "--mm-newline": "red\nbody{}",
            "--mm-long": "a".repeat(300)
          },
          "dark": {
            "--mm-good": "#000000"
          }
        }
      }),
      Some(".ok { color: var(--mm-good); }"),
    );
    let result = list_theme_plugins(tmp.path());
    assert!(result.errors.is_empty(), "errors: {:?}", result.errors);
    assert_eq!(result.plugins.len(), 1);
    let pkg = &result.plugins[0];
    assert_eq!(pkg.tokens.light.len(), 1);
    assert_eq!(
      pkg.tokens.light.get("--mm-good").map(String::as_str),
      Some("#ffffff")
    );
    assert_eq!(
      pkg.tokens.dark.get("--mm-good").map(String::as_str),
      Some("#000000")
    );
    assert!(pkg.warnings.len() >= 5, "warnings: {:?}", pkg.warnings);

    // Import path must sanitize tokens consistently and surface warnings.
    let manifest = serde_json::json!({
      "schemaVersion": 1,
      "id": "import-tokens",
      "name": "Import Tokens",
      "tokens": {
        "light": {
          "--mm-safe": "#123456",
          "--bad-key": "#000",
          "--mm-danger": "#fff; } body { color: red"
        }
      },
      "css": ".import-tokens { color: var(--mm-safe); }"
    })
    .to_string();
    let imported =
      import_theme_plugin(tmp.path(), &manifest, None).expect("import with unsafe tokens is sanitized");
    assert_eq!(
      imported.tokens.light.get("--mm-safe").map(String::as_str),
      Some("#123456")
    );
    assert!(!imported.tokens.light.contains_key("--bad-key"));
    assert!(!imported.tokens.light.contains_key("--mm-danger"));
    assert!(!imported.warnings.is_empty());
  }

  #[test]
  fn import_list_delete_cycle_and_sample_naming() {
    let tmp = TempDir::new();
    let manifest = serde_json::json!({
      "schemaVersion": 1,
      "id": "imported-theme",
      "name": "Imported Theme",
      "nameZh": "导入主题",
      "description": "imported theme",
      "descriptionZh": "导入测试主题",
      "version": "1.0.0",
      "author": "tester",
      "modes": ["light", "dark"],
      "preview": {
        "light": {
          "bg": "#ffffff",
          "surface": "#fafafa",
          "accent": "#336699",
          "text": "#111111"
        }
      },
      "tokens": {
        "light": { "--mm-accent": "#336699" },
        "dark": { "--mm-accent": "#88aadd" }
      }
    })
    .to_string();
    let css = ".imported { color: var(--mm-accent); border: 1px solid #dddddd; }";

    let pkg = import_theme_plugin(tmp.path(), &manifest, Some(css)).expect("import succeeds");
    assert_eq!(pkg.id, "imported-theme");
    assert_eq!(pkg.source, "user");
    assert_eq!(pkg.css, css);
    assert_eq!(
      pkg.tokens.light.get("--mm-accent").map(String::as_str),
      Some("#336699")
    );
    assert_eq!(pkg.modes, vec!["light", "dark"]);
    assert_eq!(pkg.name_zh.as_deref(), Some("导入主题"));
    assert!(pkg
      .dir_path
      .as_deref()
      .is_some_and(|path| path.ends_with("imported-theme")));

    let plugin_dir = tmp.themes().join("imported-theme");
    assert!(plugin_dir.join("manifest.json").is_file());
    assert!(plugin_dir.join("theme.css").is_file());

    // Duplicate import must be rejected.
    assert!(import_theme_plugin(tmp.path(), &manifest, Some(css)).is_err());

    let listed = list_theme_plugins(tmp.path());
    assert!(listed.errors.is_empty(), "errors: {:?}", listed.errors);
    assert_eq!(listed.plugins.len(), 1);
    assert_eq!(listed.plugins[0].id, pkg.id);
    assert_eq!(listed.plugins[0].css, pkg.css);
    assert_eq!(listed.plugins[0].tokens, pkg.tokens);
    assert_eq!(listed.plugins[0].dir_path, pkg.dir_path);

    delete_theme_plugin(tmp.path(), "imported-theme").expect("delete succeeds");
    assert!(!plugin_dir.exists());
    assert!(list_theme_plugins(tmp.path()).plugins.is_empty());
    assert!(delete_theme_plugin(tmp.path(), "imported-theme").is_err());

    let first = create_sample_theme_plugin(tmp.path()).expect("sample 1");
    assert_eq!(first.id, "my-retro-custom");
    assert_eq!(first.source, "user");
    assert!(first.tokens.light.contains_key("--mm-bg"));
    assert!(!first.css.is_empty());
    assert!(first.warnings.is_empty(), "warnings: {:?}", first.warnings);
    assert!(tmp
      .themes()
      .join("my-retro-custom")
      .join("manifest.json")
      .is_file());
    assert!(tmp
      .themes()
      .join("my-retro-custom")
      .join("theme.css")
      .is_file());

    let second = create_sample_theme_plugin(tmp.path()).expect("sample 2");
    assert_eq!(second.id, "my-retro-custom-2");

    let listed = list_theme_plugins(tmp.path());
    assert!(listed.errors.is_empty(), "errors: {:?}", listed.errors);
    let ids: Vec<&str> = listed.plugins.iter().map(|pkg| pkg.id.as_str()).collect();
    assert_eq!(ids, vec!["my-retro-custom", "my-retro-custom-2"]);
  }

  #[test]
  fn enforces_file_size_limits_and_writes_themes_readme() {
    let tmp = TempDir::new();
    let themes = tmp.themes();
    fs::create_dir_all(&themes).expect("create themes dir");

    // Manifest over 64 KiB is rejected.
    let oversize = themes.join("oversize-manifest");
    fs::create_dir_all(&oversize).expect("create plugin dir");
    let padding = " ".repeat((MAX_MANIFEST_BYTES as usize) + 16);
    write_file(
      &oversize.join("manifest.json"),
      &format!(
        "{{\"schemaVersion\":1,\"id\":\"oversize-manifest\",\"name\":\"Oversize\"}}{padding}"
      ),
    );
    let result = list_theme_plugins(tmp.path());
    assert!(result.plugins.is_empty());
    assert!(result
      .errors
      .iter()
      .any(|err| err.id == "oversize-manifest" && err.error.contains("上限")));

    // CSS over 256 KiB is rejected.
    let big_css = themes.join("oversize-css");
    fs::create_dir_all(&big_css).expect("create plugin dir");
    write_file(
      &big_css.join("manifest.json"),
      &serde_json::json!({
        "schemaVersion": 1,
        "id": "oversize-css",
        "name": "Oversize CSS"
      })
      .to_string(),
    );
    write_file(
      &big_css.join("theme.css"),
      &format!("/*{}*/", "a".repeat((MAX_CSS_BYTES as usize) + 16)),
    );
    let result = list_theme_plugins(tmp.path());
    assert!(result.plugins.is_empty());
    assert!(result
      .errors
      .iter()
      .any(|err| err.id == "oversize-css" && err.error.contains("上限")));

    // Single-file plugin over 256 KiB is rejected.
    write_file(
      &themes.join("oversize-single.theme.json"),
      &format!(
        "{{\"schemaVersion\":1,\"id\":\"oversize-single\",\"name\":\"Big\",\"css\":\"{}\"}}",
        "a".repeat((MAX_SINGLE_FILE_BYTES as usize) + 16)
      ),
    );
    let result = list_theme_plugins(tmp.path());
    assert!(result.plugins.is_empty());
    assert!(result.errors.iter().any(|err| err.id == "oversize-single"));

    // README helper creates the directory guide once and keeps user edits.
    let readme_tmp = TempDir::new();
    let dir = ensure_themes_dir(readme_tmp.path()).expect("ensure themes dir");
    ensure_themes_readme(&dir).expect("write readme");
    let readme_path = dir.join("README.txt");
    let readme = fs::read_to_string(&readme_path).expect("read readme");
    assert!(readme.contains("Theme plugin directory"));
    assert!(readme.contains("manifest.json"));
    fs::write(&readme_path, "custom notes").expect("edit readme");
    ensure_themes_readme(&dir).expect("keep existing readme");
    assert_eq!(
      fs::read_to_string(&readme_path).expect("read kept readme"),
      "custom notes"
    );
  }
  #[test]
  fn rejects_comment_string_bypass_image_set_and_guard_layer() {
    assert!(audit_css(".x{content:\"/*\"} .y{background:url(\"https://evil.example/a.png\")}").is_err());
    assert!(audit_css(".x{content:'/*'} .y{background:url(http://evil.example/a.png)}").is_err());
    assert!(audit_css(".x{content:\"escaped quote \\\" /*\"} .y{background:url(https://evil.example/a.png)}").is_err());
    assert!(audit_css(".x{background-image:image-set(\"https://evil.example/a.png\" 1x)}").is_err());
    assert!(audit_css(".x{background-image:-webkit-image-set(url(\"https://evil.example/a.png\") 1x)}").is_err());
    assert!(audit_css(".x{background-image:image-set(\"//evil.example/a.png\" 1x)}").is_err());
    assert!(audit_css(".x{background-image:image-set(\"data:image/svg+xml,<svg></svg>\" 1x)}").is_err());
    assert!(audit_css(".x{background-image:image-set(\"http://evil.example/a.png\" 1x)}").is_err());
    assert!(audit_css(".x{background-image:image-set(\"data:image/png;base64,AAAA\" 1x)}").is_ok());
    assert!(audit_css(".x{background:url(vbscript:MsgBox(1))}").is_err());
    assert!(audit_css(".x{background:vbscript:MsgBox(1)}").is_err());
    assert!(audit_css(".x{--mm-x: javascript:alert(1)}").is_err());
    assert!(audit_css("@layer mm-guard { .wx-detail-drawer { width: 400px; } }").is_err());
    assert!(audit_css("@layer/**/mm-guard { .a { color: red; } }").is_err());
    assert!(audit_css("@layer mm-guard; .a{color:red;}").is_err());
    assert!(audit_css("@layer   mm-guard { .a{} }").is_err());
    assert!(audit_css("@layer custom-layer { .a { color: red; } }").is_ok());
  }

  #[test]
  fn allows_modern_behavior_properties_and_blocks_legacy_behavior() {
    assert!(audit_css(".a{overscroll-behavior: contain;}").is_ok());
    assert!(audit_css(".a{scroll-behavior: smooth;}").is_ok());
    assert!(audit_css(".a{transition-behavior: allow-discrete;}").is_ok());
    assert!(audit_css(".a{-webkit-overscroll-behavior: none;}").is_ok());
    assert!(audit_css(".a{behavior: url(#default#time2);}").is_err());
    assert!(audit_css(".a{behavior:none}").is_err());
    assert!(contains_css_property(".a{behavior: none}", "behavior"));
    assert!(contains_css_property("behavior: none", "behavior"));
    assert!(!contains_css_property(".a{overscroll-behavior: contain}", "behavior"));
    assert!(!contains_css_property(".a{scroll-behavior: smooth}", "behavior"));
    assert!(!contains_css_property(".a{transition-behavior: allow-discrete}", "behavior"));
    assert!(sanitize_token_value("behavior: none").is_none());
    assert!(sanitize_token_value("vbscript:MsgBox(1)").is_none());
    assert!(sanitize_token_value("image-set(\"https://evil.example/a.png\" 1x)").is_none());
  }

  #[test]
  fn import_rejects_external_css_file_manifest_and_oversized_custom_css() {
    let tmp = TempDir::new();
    let dir_manifest = serde_json::json!({
      "schemaVersion": 1,
      "id": "dir-only",
      "name": "Dir Only",
      "description": "references external css",
      "version": "1.0.0",
      "author": "tester",
      "cssFile": "theme.css"
    })
    .to_string();
    let err = import_theme_plugin(tmp.path(), &dir_manifest, None).expect_err("cssFile-only manifest must be rejected");
    assert!(err.contains("外部样式文件"), "unexpected error: {err}");
    assert!(!tmp.themes().join("dir-only").exists());

    let err_blank = import_theme_plugin(tmp.path(), &dir_manifest, Some("   "))
      .expect_err("blank custom_css with cssFile-only manifest must be rejected");
    assert!(err_blank.contains("外部样式文件"), "unexpected error: {err_blank}");
    assert!(!tmp.themes().join("dir-only").exists());

    let inline_manifest = serde_json::json!({
      "schemaVersion": 1,
      "id": "oversized-custom",
      "name": "Oversized Custom",
      "css": ".ok { color: red; }"
    })
    .to_string();
    let oversized = "a".repeat(MAX_CSS_BYTES as usize + 1);
    let err_big = import_theme_plugin(tmp.path(), &inline_manifest, Some(&oversized))
      .expect_err("oversized custom_css must be rejected");
    assert!(err_big.contains("256 KiB"), "unexpected error: {err_big}");
    assert!(!tmp.themes().join("oversized-custom").exists());

    // cssFile + explicit custom_css remains allowed (CSS is provided inline).
    let ok = import_theme_plugin(
      tmp.path(),
      &dir_manifest,
      Some(".dir-only { border: 1px solid #ccc; }"),
    )
    .expect("manifest with cssFile plus custom_css should import");
    assert_eq!(ok.id, "dir-only");
  }

  #[test]
  fn rejects_windows_reserved_device_names() {
    for reserved in [
      "con", "prn", "aux", "nul", "com1", "com2", "com9", "lpt1", "lpt9",
    ] {
      assert!(
        validate_plugin_id(reserved).is_err(),
        "expected Windows reserved name rejected: {reserved}"
      );
    }
    for allowed in ["console", "com10", "lpt10", "con-artist", "null"] {
      assert!(
        validate_plugin_id(allowed).is_ok(),
        "expected non-reserved id allowed: {allowed}"
      );
    }

    let tmp = TempDir::new();
    let manifest = serde_json::json!({
      "schemaVersion": 1,
      "id": "con",
      "name": "Reserved",
      "css": ".reserved { color: red; }"
    })
    .to_string();
    assert!(import_theme_plugin(tmp.path(), &manifest, None).is_err());

    let themes = tmp.themes();
    fs::create_dir_all(&themes).expect("create themes dir");
    write_file(
      &themes.join("nul.theme.json"),
      &serde_json::json!({
        "schemaVersion": 1,
        "id": "nul",
        "name": "Nul",
        "css": ".reserved { color: red; }"
      })
      .to_string(),
    );
    let result = list_theme_plugins(tmp.path());
    assert!(result.plugins.is_empty());
    assert!(result
      .errors
      .iter()
      .any(|err| err.id == "nul" && err.error.contains("Windows 保留设备名")));
  }

  #[test]
  fn delete_rejects_directory_without_manifest() {
    let tmp = TempDir::new();
    let themes = tmp.themes();
    fs::create_dir_all(&themes).expect("create themes dir");
    let stray = themes.join("stray-dir");
    fs::create_dir_all(&stray).expect("create stray dir");
    write_file(&stray.join("notes.txt"), "user data");

    let err = delete_theme_plugin(tmp.path(), "stray-dir").expect_err("missing manifest must block delete");
    assert!(err.contains("manifest.json"), "unexpected error: {err}");
    assert!(stray.join("notes.txt").exists());
  }

  #[test]
  fn protects_alma_soft_dark_builtin_id() {
    assert!(BUILTIN_THEME_IDS.contains(&"alma-soft-dark"));
    assert!(validate_plugin_id("alma-soft-dark").is_err());

    // Import must refuse the reserved id and leave nothing behind.
    let tmp = TempDir::new();
    let manifest = serde_json::json!({
      "schemaVersion": 1,
      "id": "alma-soft-dark",
      "name": "Alma Soft Dark",
      "css": ".alma-sidebar { --mm-accent: #45474e; }"
    })
    .to_string();
    let err = import_theme_plugin(tmp.path(), &manifest, None)
      .expect_err("reserved builtin id must not be importable");
    assert!(err.contains("内置"), "unexpected error: {err}");
    assert!(!tmp.themes().join("alma-soft-dark").exists());
    assert!(!tmp.themes().join("alma-soft-dark.theme.json").exists());

    // Hand-placed plugins using the reserved id are reported, never loaded, and never deleted.
    let themes = tmp.themes();
    write_dir_plugin(
      &themes,
      "alma-soft-dark",
      serde_json::json!({
        "schemaVersion": 1,
        "id": "alma-soft-dark",
        "name": "Alma Soft Dark"
      }),
      Some(".alma-sidebar { color: red; }"),
    );
    write_file(
      &themes.join("alma-soft-dark.theme.json"),
      &serde_json::json!({
        "schemaVersion": 1,
        "id": "alma-soft-dark",
        "name": "Alma Soft Dark",
        "css": ".alma-sidebar { color: red; }"
      })
      .to_string(),
    );
    let result = list_theme_plugins(tmp.path());
    assert!(result.plugins.is_empty(), "plugins: {:?}", result.plugins);
    assert!(result
      .errors
      .iter()
      .any(|err| err.id == "alma-soft-dark" && err.error.contains("内置")));
    let err = delete_theme_plugin(tmp.path(), "alma-soft-dark")
      .expect_err("reserved builtin id must not be deletable");
    assert!(err.contains("内置"), "unexpected error: {err}");
    assert!(themes.join("alma-soft-dark").join("manifest.json").is_file());
    assert!(themes.join("alma-soft-dark.theme.json").is_file());
  }

  #[test]
  fn rejects_protected_layout_token_keys() {
    // Reserved layout variables cannot be declared as manifest tokens.
    for reserved in ["--mm-sidebar-w", "--mm-topbar-h", "--wx-rail-w", "--wx-list-w"] {
      assert!(
        !is_valid_token_key(reserved),
        "expected reserved token key rejected: {reserved}"
      );
    }
    // Near-miss names that merely share a prefix stay valid.
    for allowed in [
      "--mm-sidebar",
      "--mm-sidebar-width",
      "--mm-sidebar-w-custom",
      "--mm-topbar",
      "--mm-topbar-height",
      "--mm-accent",
    ] {
      assert!(is_valid_token_key(allowed), "expected valid token key: {allowed}");
    }

    let tmp = TempDir::new();
    write_dir_plugin(
      &tmp.themes(),
      "layout-tokens",
      serde_json::json!({
        "schemaVersion": 1,
        "id": "layout-tokens",
        "name": "Layout Tokens",
        "tokens": {
          "light": {
            "--mm-sidebar-w": "256px",
            "--mm-topbar-h": "42px",
            "--mm-accent": "#45474e"
          }
        }
      }),
      Some(".ok { color: var(--mm-accent); }"),
    );
    let result = list_theme_plugins(tmp.path());
    assert!(result.errors.is_empty(), "errors: {:?}", result.errors);
    assert_eq!(result.plugins.len(), 1);
    let pkg = &result.plugins[0];
    assert_eq!(pkg.tokens.light.len(), 1);
    assert_eq!(
      pkg.tokens.light.get("--mm-accent").map(String::as_str),
      Some("#45474e")
    );
    assert!(
      pkg.warnings.iter().any(|w| w.contains("--mm-sidebar-w")),
      "warnings: {:?}",
      pkg.warnings
    );
    assert!(
      pkg.warnings.iter().any(|w| w.contains("--mm-topbar-h")),
      "warnings: {:?}",
      pkg.warnings
    );
  }

  #[test]
  fn blocks_protected_layout_variable_assignments_in_css() {
    // Every protected layout variable must be rejected when assigned, in any selector,
    // with or without whitespace, semicolon or !important.
    for name in [
      "--wx-rail-w",
      "--wx-list-w",
      "--wx-list-search-pl",
      "--wx-stage-header-pl",
      "--mm-sidebar-w",
      "--mm-topbar-h",
    ] {
      assert!(
        audit_css(&format!(":root {{ {name}: 120px; }}")).is_err(),
        "expected assignment rejected: {name}"
      );
      assert!(
        audit_css(&format!(".alma-sidebar{{{name}   : 0px !important}}")).is_err(),
        "expected assignment rejected: {name}"
      );
      let raw = format!(".x {{ {name}: 1px; }}");
      let lower = raw.to_ascii_lowercase();
      let normalized = normalize_css_for_audit(&lower);
      assert!(
        contains_dangerous_css_syntax(&lower, &normalized),
        "expected dangerous syntax flag: {name}"
      );
    }

    let blocked = [
      (":root rail", ":root { --wx-rail-w: 120px; }"),
      (":root list", ":root { --wx-list-w: 100px; }"),
      ("sidebar", ".alma-sidebar { --mm-sidebar-w: 80px; }"),
      ("stage header padding", ".wx-stage-header { --wx-stage-header-pl: 0px; }"),
      ("list search padding", ".wx-middle-col { --wx-list-search-pl:0 }"),
      ("topbar", ":root{--mm-topbar-h:42px}"),
      ("mixed case", ".a { --MM-Sidebar-W: 80px; }"),
      ("comment split name", ".a { --mm-/**/sidebar-w: 80px; }"),
      ("comment before colon", ".a { --mm-topbar-h/**/: 42px; }"),
      ("escaped letter", r".a { --mm-\73 idebar-w: 80px; }"),
      ("escaped colon (conservative)", r".a { --mm-sidebar-w\3a 80px; }"),
      ("escaped dashes", r".a { \2d\2d mm-sidebar-w: 80px; }"),
      ("no semicolon", ".alma-sidebar { --mm-sidebar-w: 80px }"),
      ("inside media", "@media (min-width: 0) { .x { --wx-list-w: 1px; } }"),
      ("after comment", "/* note */ :root { --wx-rail-w: 120px; }"),
    ];
    for (label, css) in blocked {
      let err = audit_css(css).err().unwrap_or_default();
      assert!(!err.is_empty(), "expected blocked: {label}: {css}");
      assert!(err.contains("布局变量"), "unexpected error for {label}: {err}");
    }

    let allowed = [
      ("read sidebar width", ".alma-sidebar { width: var(--mm-sidebar-w); }"),
      ("read with fallback", ".wx-stage-header { padding-left: var(--wx-stage-header-pl, 0px); }"),
      ("read topbar height", ".wx-stage-header { height: var(--mm-topbar-h); }"),
      ("spaced var", ".a { width: var( --mm-sidebar-w ); }"),
      ("legacy read", ".a { margin-right: var(--wx-list-w, 264px); }"),
      ("normal token", ":root { --mm-accent: #45474e; }"),
      (
        "near miss names",
        ".a { --mm-sidebar: 1px; --mm-sidebar-width: 2px; --mm-topbar-height: 3px; }",
      ),
      ("suffixed name", ".a { --mm-sidebar-w-custom: 1px; }"),
      ("prefixed name", ".a { --x--mm-sidebar-w: 1px; }"),
      (
        "assignment only inside comment",
        "/* --mm-sidebar-w: 80px; :root { --wx-rail-w: 120px } */ .a { color: red; }",
      ),
    ];
    for (label, css) in allowed {
      assert!(audit_css(css).is_ok(), "expected allowed: {label}: {css}");
      let lower = css.to_ascii_lowercase();
      let normalized = normalize_css_for_audit(&lower);
      assert!(
        !contains_dangerous_css_syntax(&lower, &normalized),
        "expected safe flag: {label}: {css}"
      );
    }

    // Token values may read layout variables but never declare them.
    assert!(sanitize_token_value("var(--mm-sidebar-w)").is_some());
    assert!(sanitize_token_value("var(--mm-sidebar-w, 256px)").is_some());
    assert!(sanitize_token_value("--mm-sidebar-w: 80px").is_none());

    // Loading and importing plugins that override layout variables must fail.
    let tmp = TempDir::new();
    write_dir_plugin(
      &tmp.themes(),
      "layout-override",
      serde_json::json!({
        "schemaVersion": 1,
        "id": "layout-override",
        "name": "Layout Override"
      }),
      Some(":root { --mm-accent: #45474e; } .alma-sidebar { --mm-sidebar-w: 80px; }"),
    );
    let result = list_theme_plugins(tmp.path());
    assert!(result.plugins.is_empty(), "plugins: {:?}", result.plugins);
    assert!(result
      .errors
      .iter()
      .any(|err| err.id == "layout-override" && err.error.contains("布局变量")));

    let manifest = serde_json::json!({
      "schemaVersion": 1,
      "id": "layout-import",
      "name": "Layout Import",
      "css": ":root { --wx-rail-w: 120px; }"
    })
    .to_string();
    let err =
      import_theme_plugin(tmp.path(), &manifest, None).expect_err("layout override must be rejected");
    assert!(err.contains("布局变量"), "unexpected error: {err}");
    assert!(!tmp.themes().join("layout-import").exists());
  }

  #[test]
  fn blocks_guarded_property_at_rule_targeting_layout_variables() {
    // Every protected layout variable must be rejected when registered via @property.
    for name in [
      "--wx-rail-w",
      "--wx-list-w",
      "--wx-list-search-pl",
      "--wx-stage-header-pl",
      "--mm-sidebar-w",
      "--mm-topbar-h",
    ] {
      let css = format!(
        "@property {name} {{ syntax: \"<length>\"; inherits: false; initial-value: 0px; }}"
      );
      let err = audit_css(&css).err().unwrap_or_default();
      assert!(!err.is_empty(), "expected blocked: {css}");
      assert!(err.contains("@property"), "unexpected error for {name}: {err}");
      assert!(err.contains("布局变量"), "unexpected error for {name}: {err}");
      let raw = css.to_ascii_lowercase();
      let normalized = normalize_css_for_audit(&raw);
      assert!(
        contains_dangerous_css_syntax(&raw, &normalized),
        "expected dangerous syntax flag: {name}"
      );
      assert!(
        sanitize_token_value(&css).is_none(),
        "expected token value rejected: {name}"
      );
      assert!(
        sanitize_token_value(&format!("@property {name}")).is_none(),
        "expected @property token value rejected: {name}"
      );
    }

    let blocked = [
      (
        "canonical sidebar",
        "@property --mm-sidebar-w { syntax: \"<length>\"; inherits: false; initial-value: 0px; }",
      ),
      (
        "canonical topbar",
        "@property --mm-topbar-h { syntax: \"<length>\"; inherits: false; initial-value: 0px; }",
      ),
      (
        "canonical rail",
        "@property --wx-rail-w { syntax: \"<length>\"; inherits: false; initial-value: 0px; }",
      ),
      (
        "canonical list",
        "@property --wx-list-w { syntax: \"<length>\"; inherits: false; initial-value: 0px; }",
      ),
      (
        "canonical search padding",
        "@property --wx-list-search-pl { syntax: \"<length>\"; inherits: false; initial-value: 0px; }",
      ),
      (
        "canonical stage header padding",
        "@property --wx-stage-header-pl { syntax: \"<length>\"; inherits: false; initial-value: 0px; }",
      ),
      (
        "comment split @property",
        "@pro/**/perty --mm-sidebar-w { syntax: \"<length>\"; inherits: false; initial-value: 0px; }",
      ),
      (
        "comment before variable name",
        "@property /* note */ --mm-topbar-h { syntax: \"<length>\"; inherits: false; initial-value: 0px; }",
      ),
      (
        "escaped @property",
        r#"\@property --mm-sidebar-w { syntax: "<length>"; inherits: false; initial-value: 0px; }"#,
      ),
      (
        "escaped letter in @property",
        r#"@\70 roperty --mm-sidebar-w { syntax: "<length>"; inherits: false; initial-value: 0px; }"#,
      ),
      (
        "escaped dashes in variable name",
        r#"@property \2d\2d mm-sidebar-w { syntax: "<length>"; inherits: false; initial-value: 0px; }"#,
      ),
      (
        "escaped letter in variable name",
        r#"@property --mm-sidebar-\77  { syntax: "<length>"; inherits: false; initial-value: 0px; }"#,
      ),
      (
        "uppercase",
        "@PROPERTY --MM-SIDEBAR-W { SYNTAX: \"<length>\"; INHERITS: FALSE; INITIAL-VALUE: 0PX; }",
      ),
      (
        "mixed case",
        "@Property --Mm-Topbar-H { syntax: \"<length>\"; inherits: false; initial-value: 0px; }",
      ),
      (
        "multiple whitespace and newlines",
        "@property\n\n   --wx-list-w\n{\n  syntax: \"<length>\";\n  inherits: false;\n  initial-value: 0px;\n}",
      ),
      (
        "tab separated",
        "@property\t--wx-rail-w\t{ syntax: \"<length>\"; inherits: false; initial-value: 0px; }",
      ),
      (
        "after other rules",
        ".alma-sidebar { --mm-accent: #45474e; } @property --mm-sidebar-w { syntax: \"<length>\"; inherits: false; initial-value: 0px; }",
      ),
    ];
    for (label, css) in blocked {
      let err = audit_css(css).err().unwrap_or_default();
      assert!(!err.is_empty(), "expected blocked: {label}: {css}");
      assert!(
        err.contains("@property") && err.contains("布局变量"),
        "unexpected error for {label}: {err}"
      );
      let raw = css.to_ascii_lowercase();
      let normalized = normalize_css_for_audit(&raw);
      assert!(
        contains_dangerous_css_syntax(&raw, &normalized),
        "expected dangerous syntax flag: {label}: {css}"
      );
    }

    let allowed = [
      (
        "custom property registration",
        "@property --mm-custom-angle { syntax: \"<angle>\"; inherits: false; initial-value: 0deg; }",
      ),
      (
        "near miss suffix",
        "@property --mm-sidebar-width { syntax: \"<length>\"; inherits: false; initial-value: 0px; }",
      ),
      (
        "near miss prefix",
        "@property --x--mm-sidebar-w { syntax: \"<length>\"; inherits: false; initial-value: 0px; }",
      ),
      (
        "read-only reference in syntax",
        "@property --mm-custom-w { syntax: \"<length>\"; inherits: false; initial-value: var(--mm-sidebar-w); }",
      ),
      (
        "mention only inside comment",
        "/* @property --mm-sidebar-w { syntax: \"<length>\"; } */ .alma-sidebar { color: var(--mm-text); }",
      ),
      (
        "normal token next to custom registration",
        ":root { --mm-accent: #45474e; } @property --mm-custom-ease { syntax: \"*\"; inherits: false; }",
      ),
    ];
    for (label, css) in allowed {
      assert!(audit_css(css).is_ok(), "expected allowed: {label}: {css}");
      let raw = css.to_ascii_lowercase();
      let normalized = normalize_css_for_audit(&raw);
      assert!(
        !contains_dangerous_css_syntax(&raw, &normalized),
        "expected safe flag: {label}: {css}"
      );
    }

    // Loading and importing plugins that register a guarded property must fail.
    let tmp = TempDir::new();
    write_dir_plugin(
      &tmp.themes(),
      "property-override",
      serde_json::json!({
        "schemaVersion": 1,
        "id": "property-override",
        "name": "Property Override"
      }),
      Some("@property --mm-sidebar-w { syntax: \"<length>\"; inherits: false; initial-value: 0px; }"),
    );
    let result = list_theme_plugins(tmp.path());
    assert!(result.plugins.is_empty(), "plugins: {:?}", result.plugins);
    assert!(result
      .errors
      .iter()
      .any(|err| err.id == "property-override" && err.error.contains("@property")));

    let manifest = serde_json::json!({
      "schemaVersion": 1,
      "id": "property-import",
      "name": "Property Import",
      "css": "@property --wx-rail-w { syntax: \"<length>\"; inherits: false; initial-value: 0px; }"
    })
    .to_string();
    let err = import_theme_plugin(tmp.path(), &manifest, None)
      .expect_err("@property override must be rejected");
    assert!(err.contains("@property"), "unexpected error: {err}");
    assert!(!tmp.themes().join("property-import").exists());
  }

  #[test]
  fn sample_theme_targets_alma_skeleton_without_layout_overrides() {
    assert!(audit_css(SAMPLE_THEME_CSS).is_ok());
    for selector in [
      ".alma-sidebar",
      ".wx-stage-header",
      ".wx-detail-drawer",
      ".wx-chat-row.active",
    ] {
      assert!(SAMPLE_THEME_CSS.contains(selector), "missing selector: {selector}");
    }
    assert!(!SAMPLE_THEME_CSS.contains(".wx-rail"), "legacy rail selector must be gone");
    assert!(!SAMPLE_THEME_CSS.contains(".wx-middle-col"), "legacy list selector must be gone");
    assert!(SAMPLE_THEME_CSS.contains("mm-guard"), "header must mention the guarded layer");
    assert!(SAMPLE_THEME_CSS.contains("--mm-sidebar-w"), "header must mention layout variables");

    // Sample manifest tokens never touch reserved layout keys.
    let manifest = sample_manifest(SAMPLE_THEME_BASE_ID);
    let tokens = manifest["tokens"].as_object().expect("tokens object");
    for (mode, set) in tokens {
      for key in set.as_object().expect("token set object").keys() {
        assert!(is_valid_token_key(key), "invalid sample token key ({mode}): {key}");
      }
    }
  }
}
