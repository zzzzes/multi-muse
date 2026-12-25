use crate::storage::{now_ms, normalize_uuid, AccountKey, ExternalAgentKind, ExternalAgentRecord};
use url::Url;
use uuid::Uuid;

use serde_json::Value;
#[cfg(desktop)]
use std::io::{Read, Write};
#[cfg(desktop)]
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

const CLI_STDOUT_MAX_BYTES: usize = 2 * 1024 * 1024;
const OPENAI_RESPONSE_MAX_BYTES: usize = 8 * 1024 * 1024;
const OPENAI_SSE_LINE_MAX_BYTES: usize = 1024 * 1024;
const OPENAI_ERROR_BODY_MAX_BYTES: usize = 64 * 1024;
const LEGACY_AGENTME_BROWSER_BRIDGE_PORT: u16 = 17865;

fn is_loopback_host(host: &str) -> bool {
  let clean = host.trim_matches(['[', ']']).to_ascii_lowercase();
  clean == "localhost" || clean == "::1"
}

fn validate_openai_endpoint_url(raw: &str) -> Result<Url, String> {
  let trimmed = raw.trim();
  if trimmed.is_empty() {
    return Err("API Base URL 不能为空".to_string());
  }
  let candidate = if trimmed.contains("://") {
    trimmed.to_string()
  } else {
    format!("https://{trimmed}")
  };
  let parsed = Url::parse(&candidate).map_err(|_| "API Base URL 格式无效".to_string())?;
  let host = parsed.host_str().unwrap_or("").to_ascii_lowercase();
  if host.is_empty() {
    return Err("API Base URL 缺少有效主机名".to_string());
  }
  let host_trimmed = host.trim_matches(['[', ']']);
  let is_local_host = is_loopback_host(&host_trimmed)
    || parsed
      .host()
      .is_some_and(|h| matches!(h, url::Host::Ipv4(ip) if ip.is_loopback()));
  if parsed.scheme() != "https" && !(parsed.scheme() == "http" && is_local_host) {
    return Err("API Base URL 仅支持 https:// 或本机 http://localhost".to_string());
  }
  let is_blocked_metadata = match parsed.host() {
    Some(url::Host::Ipv4(ip)) => ip.is_link_local(),
    Some(url::Host::Ipv6(ip)) => {
      let seg0 = ip.segments()[0];
      let is_link_local = (seg0 & 0xffc0) == 0xfe80;
      let mapped_link_local = ip
        .to_ipv4_mapped()
        .is_some_and(|v4| v4.is_link_local());
      is_link_local || mapped_link_local
    }
    Some(url::Host::Domain(dom)) => {
      let d = dom.trim_end_matches('.').to_ascii_lowercase();
      d == "metadata.google.internal" || d == "metadata"
    }
    None => false,
  };
  if is_blocked_metadata {
    return Err("API Base URL 不允许指向云元数据或链路本地地址".to_string());
  }
  let bridge_port = parsed
    .port()
    .unwrap_or_else(|| parsed.port_or_known_default().unwrap_or(0));
  if is_local_host
    && (bridge_port == LEGACY_AGENTME_BROWSER_BRIDGE_PORT
      || bridge_port == crate::storage::DEFAULT_BROWSER_BRIDGE_PORT)
  {
    return Err("API Base URL 不允许指向本地 Browser Bridge 端口".to_string());
  }
  Ok(parsed)
}

fn append_capped_str(dst: &mut String, chunk: &str, max_bytes: usize) -> bool {
  if chunk.is_empty() || dst.len() >= max_bytes {
    return false;
  }
  let mut added = false;
  for ch in chunk.chars() {
    if dst.len().saturating_add(ch.len_utf8()) > max_bytes {
      break;
    }
    dst.push(ch);
    added = true;
  }
  added
}

async fn read_response_text_limited(
  mut resp: reqwest::Response,
  max_bytes: usize,
) -> Result<String, String> {
  if let Some(len) = resp.content_length() {
    if len > max_bytes as u64 {
      return Err("模型响应内容过大".to_string());
    }
  }
  let mut buf: Vec<u8> = Vec::new();
  while let Some(chunk) = resp
    .chunk()
    .await
    .map_err(|e| format!("读取模型响应失败: {e}"))?
  {
    if buf.len().saturating_add(chunk.len()) > max_bytes {
      return Err("模型响应内容过大".to_string());
    }
    buf.extend_from_slice(&chunk);
  }
  Ok(String::from_utf8_lossy(&buf).to_string())
}

#[derive(Debug, Clone)]
#[allow(dead_code)]
pub enum ResolvedMemberTransport {
  WebView { key: AccountKey },
  OpenAiApi { agent: ExternalAgentRecord },
  LocalCli { agent: ExternalAgentRecord },
}

#[allow(clippy::too_many_arguments)]
pub fn normalize_external_agent_input(
  id: Option<&str>,
  kind: ExternalAgentKind,
  name: &str,
  base_url: &str,
  api_key: &str,
  model: &str,
  command: &str,
  args: Vec<String>,
  workdir: Option<&str>,
  created_at_ms: Option<u64>,
) -> Result<ExternalAgentRecord, String> {
  let clean_id = match id.map(str::trim).filter(|s| !s.is_empty()) {
    Some(raw) => normalize_uuid(raw).ok_or_else(|| "外部成员 ID 格式非法".to_string())?,
    None => Uuid::new_v4().hyphenated().to_string(),
  };
  let clean_name: String = name.trim().chars().take(40).collect();
  if clean_name.is_empty() {
    return Err("成员名称不能为空".to_string());
  }

  match kind {
    ExternalAgentKind::OpenaiApi => {
      let parsed = validate_openai_endpoint_url(base_url)?;
      let clean_model: String = model.trim().chars().take(120).collect();
      if clean_model.is_empty() {
        return Err("请填写模型名称（Model）".to_string());
      }
      Ok(ExternalAgentRecord {
        id: clean_id,
        kind,
        name: clean_name,
        base_url: parsed.to_string().trim_end_matches('/').to_string(),
        api_key: api_key.trim().chars().take(512).collect(),
        model: clean_model,
        command: String::new(),
        args: Vec::new(),
        workdir: None,
        created_at_ms: created_at_ms.unwrap_or_else(now_ms),
      })
    }
    ExternalAgentKind::LocalCli => {
      let clean_cmd = command.trim();
      if clean_cmd.is_empty() {
        return Err("CLI 命令不能为空（例如 claude 或 codex）".to_string());
      }
      if clean_cmd.contains('\n') || clean_cmd.contains('\r') || clean_cmd.contains('\0') {
        return Err("CLI 命令包含非法控制字符".to_string());
      }
      if clean_cmd.chars().count() > 260 {
        return Err("CLI 命令长度不能超过 260 个字符".to_string());
      }
      let clean_args: Vec<String> = args
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .take(24)
        .collect();
      let clean_workdir = workdir
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(260).collect());
      Ok(ExternalAgentRecord {
        id: clean_id,
        kind,
        name: clean_name,
        base_url: String::new(),
        api_key: String::new(),
        model: String::new(),
        command: clean_cmd.to_string(),
        args: clean_args,
        workdir: clean_workdir,
        created_at_ms: created_at_ms.unwrap_or_else(now_ms),
      })
    }
  }
}

#[cfg_attr(not(desktop), allow(dead_code))]
pub fn build_openai_endpoint(base_url: &str) -> String {
  let clean = base_url.trim().trim_end_matches('/');
  if clean.ends_with("/chat/completions") {
    clean.to_string()
  } else {
    format!("{clean}/chat/completions")
  }
}

pub fn extract_openai_sse_delta(line: &str) -> Option<String> {
  let trimmed = line.trim();
  let payload = trimmed.strip_prefix("data:")?.trim();
  if payload.is_empty() || payload == "[DONE]" {
    return None;
  }
  let parsed: Value = serde_json::from_str(payload).ok()?;
  let choice = parsed.get("choices")?.get(0)?;
  if let Some(text) = choice
    .get("delta")
    .and_then(|d| d.get("content"))
    .and_then(|v| v.as_str())
  {
    if !text.is_empty() {
      return Some(text.to_string());
    }
  }
  if let Some(text) = choice
    .get("message")
    .and_then(|m| m.get("content"))
    .and_then(|v| v.as_str())
  {
    if !text.is_empty() {
      return Some(text.to_string());
    }
  }
  if let Some(text) = choice.get("text").and_then(|v| v.as_str()) {
    if !text.is_empty() {
      return Some(text.to_string());
    }
  }
  None
}

#[cfg_attr(not(desktop), allow(dead_code))]
pub fn build_cli_args_and_stdin(args: &[String], prompt: &str) -> (Vec<String>, Option<String>) {
  let uses_placeholder = args.iter().any(|a| a.contains("{prompt}"));
  if uses_placeholder {
    let mut resolved: Vec<String> = Vec::with_capacity(args.len() + 1);
    for (idx, arg) in args.iter().enumerate() {
      let prev_is_end_opts = resolved.last().is_some_and(|p| p == "--");
      let prev_is_option = resolved
        .last()
        .is_some_and(|p| p.starts_with('-') && p != "--");
      if arg == "{prompt}" {
        let is_last = idx + 1 == args.len();
        if prompt.starts_with('-') && !prev_is_end_opts {
          if is_last && !prev_is_option {
            // 只有 {prompt} 位于参数列表末尾且前一项不是选项时才插入 -- 结束选项解析。
            resolved.push("--".to_string());
            resolved.push(prompt.to_string());
          } else {
            // 作为上一选项的参数值，或后面还有其他模板参数（如 exec {prompt} --json）：
            // 用前导空白阻止 CLI 把 -xxx 识别为危险选项，同时不把后续参数变成位置参数。
            resolved.push(format!(" {prompt}"));
          }
        } else {
          resolved.push(prompt.to_string());
        }
      } else if arg.starts_with("{prompt}") {
        let replaced = arg.replace("{prompt}", prompt);
        if prompt.starts_with('-') && !prev_is_end_opts {
          // 前缀嵌入 prompt 同样可能让整个参数以 - 开头，前置空格阻止被解析为选项。
          resolved.push(format!(" {replaced}"));
        } else {
          resolved.push(replaced);
        }
      } else {
        resolved.push(arg.replace("{prompt}", prompt));
      }
    }
    (resolved, None)
  } else {
    (args.to_vec(), Some(prompt.to_string()))
  }
}

pub async fn execute_openai_api_turn<F>(
  agent: &ExternalAgentRecord,
  system_prompt: &str,
  user_prompt: &str,
  on_progress: F,
) -> Result<String, String>
where
  F: FnMut(String),
{
  execute_openai_api_turn_with_attachments(agent, system_prompt, user_prompt, &[], on_progress).await
}

fn shared_openai_api_client() -> Result<&'static reqwest::Client, String> {
  static OPENAI_API_CLIENT: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();
  if let Some(c) = OPENAI_API_CLIENT.get() {
    return Ok(c);
  }
  let built = crate::platform::new_reqwest_client_builder()
    .connect_timeout(Duration::from_secs(15))
    .timeout(Duration::from_secs(120))
    .pool_idle_timeout(Duration::from_secs(90))
    .pool_max_idle_per_host(8)
    .http2_keep_alive_interval(Duration::from_secs(30))
    .http2_keep_alive_while_idle(true)
    .tcp_keepalive(Duration::from_secs(30))
    .redirect(reqwest::redirect::Policy::custom(|attempt| {
      if attempt.previous().len() > 8 {
        attempt.error("模型 API 重定向次数过多")
      } else if !crate::protocol_client::is_safe_public_url(attempt.url().as_str(), true) {
        attempt.error("拒绝模型 API 重定向到内网、回环、元数据或明文 HTTP 地址")
      } else {
        attempt.follow()
      }
    }))
    .build()
    .map_err(|e| format!("初始化 API HTTP 客户端失败: {e}"))?;
  Ok(OPENAI_API_CLIENT.get_or_init(|| built))
}

pub async fn execute_openai_api_turn_with_attachments<F>(
  agent: &ExternalAgentRecord,
  system_prompt: &str,
  user_prompt: &str,
  attachments: &[crate::protocol_client::DirectUploadAttachment],
  mut on_progress: F,
) -> Result<String, String>
where
  F: FnMut(String),
{
  validate_openai_endpoint_url(&agent.base_url)?;
  let endpoint = build_openai_endpoint(&agent.base_url);
  validate_openai_endpoint_url(&endpoint)?;
  let client = shared_openai_api_client()?;

  let mut messages = Vec::new();
  if !system_prompt.trim().is_empty() {
    messages.push(serde_json::json!({
      "role": "system",
      "content": system_prompt.trim()
    }));
  }
  let mut image_parts: Vec<Value> = Vec::new();
  let mut non_image_notes: Vec<String> = Vec::new();
  for att in attachments {
    let mime = att.mime_type.trim();
    if mime.to_ascii_lowercase().starts_with("image/") && !att.data_base64.trim().is_empty() {
      let data_url = format!("data:{mime};base64,{}", att.data_base64.trim());
      image_parts.push(serde_json::json!({
        "type": "image_url",
        "image_url": { "url": data_url }
      }));
    } else {
      non_image_notes.push(format!(
        "[用户附件: {} ({}, {} bytes)]",
        att.name,
        if mime.is_empty() { "application/octet-stream" } else { mime },
        att.size
      ));
    }
  }
  let effective_user_prompt = if non_image_notes.is_empty() {
    user_prompt.to_string()
  } else if user_prompt.trim().is_empty() {
    non_image_notes.join("\n")
  } else {
    format!("{}\n\n{}", user_prompt.trim(), non_image_notes.join("\n"))
  };
  if image_parts.is_empty() {
    messages.push(serde_json::json!({
      "role": "user",
      "content": effective_user_prompt
    }));
  } else {
    let mut parts = Vec::with_capacity(image_parts.len() + 1);
    parts.push(serde_json::json!({
      "type": "text",
      "text": effective_user_prompt
    }));
    parts.extend(image_parts);
    messages.push(serde_json::json!({
      "role": "user",
      "content": parts
    }));
  }

  let body = serde_json::json!({
    "model": agent.model,
    "stream": true,
    "messages": messages,
  });

  let body_bytes = serde_json::to_vec(&body).map_err(|e| format!("序列化 API 请求失败: {e}"))?;
  let mut req = client
    .post(&endpoint)
    .header(reqwest::header::CONTENT_TYPE, "application/json")
    .body(body_bytes);
  if !agent.api_key.trim().is_empty() {
    req = req.bearer_auth(agent.api_key.trim());
  }

  let mut resp = req
    .send()
    .await
    .map_err(|e| format!("请求模型 API 失败: {e}"))?;

  let status = resp.status();
  if !status.is_success() {
    let raw_err = read_response_text_limited(resp, OPENAI_ERROR_BODY_MAX_BYTES)
      .await
      .unwrap_or_default();
    let msg = serde_json::from_str::<Value>(&raw_err)
      .ok()
      .and_then(|v| {
        v.get("error")
          .and_then(|e| e.get("message"))
          .and_then(|m| m.as_str())
          .map(|s| s.to_string())
      })
      .unwrap_or_else(|| raw_err.chars().take(240).collect());
    return Err(format!("HTTP {}: {}", status.as_u16(), msg.trim()));
  }

  let content_type = resp
    .headers()
    .get(reqwest::header::CONTENT_TYPE)
    .and_then(|v| v.to_str().ok())
    .unwrap_or("")
    .to_ascii_lowercase();

  if !content_type.contains("text/event-stream") && content_type.contains("json") {
    let raw_json = read_response_text_limited(resp, OPENAI_RESPONSE_MAX_BYTES).await?;
    let parsed: Value =
      serde_json::from_str(&raw_json).map_err(|e| format!("解析模型 JSON 失败: {e}"))?;
    let reply = parsed
      .get("choices")
      .and_then(|c| c.get(0))
      .and_then(|c0| c0.get("message"))
      .and_then(|m| m.get("content"))
      .and_then(|v| v.as_str())
      .map(|s| s.trim().to_string())
      .filter(|s| !s.is_empty())
      .ok_or_else(|| "API 返回的 JSON 中缺少回复内容".to_string())?;
    return Ok(reply);
  }

  let mut accumulated = String::new();
  let mut line_buf: Vec<u8> = Vec::new();
  let mut raw_fallback: Vec<u8> = Vec::new();
  let mut last_emit = Instant::now()
    .checked_sub(Duration::from_secs(1))
    .unwrap_or_else(Instant::now);

  while let Some(chunk) = resp
    .chunk()
    .await
    .map_err(|e| format!("流式读取 API 响应中断: {e}"))?
  {
    if raw_fallback.len() < 16384 {
      let take = (16384 - raw_fallback.len()).min(chunk.len());
      raw_fallback.extend_from_slice(&chunk[..take]);
    }
    if line_buf.len().saturating_add(chunk.len()) > OPENAI_SSE_LINE_MAX_BYTES * 2 {
      // 极端超长单行不应无限占用内存；先尝试消费其中已有的完整行。
      if !chunk.contains(&b'\n') {
        return Err("模型 SSE 单行响应过大".to_string());
      }
    }
    line_buf.extend_from_slice(&chunk);
    while let Some(pos) = line_buf.iter().position(|&b| b == b'\n') {
      let line_bytes: Vec<u8> = line_buf.drain(..=pos).collect();
      let line = String::from_utf8_lossy(&line_bytes);
      if let Some(delta) = extract_openai_sse_delta(&line) {
        if accumulated.len().saturating_add(delta.len()) > OPENAI_RESPONSE_MAX_BYTES {
          return Err("模型 API 响应内容过大".to_string());
        }
        accumulated.push_str(&delta);
      }
    }
    if line_buf.len() > OPENAI_SSE_LINE_MAX_BYTES {
      return Err("模型 SSE 单行响应过大".to_string());
    }
    if !accumulated.is_empty() && last_emit.elapsed() >= Duration::from_millis(180) {
      last_emit = Instant::now();
      on_progress(accumulated.trim().to_string());
    }
  }

  if !line_buf.is_empty() {
    let line = String::from_utf8_lossy(&line_buf);
    if let Some(delta) = extract_openai_sse_delta(&line) {
      if accumulated.len().saturating_add(delta.len()) > OPENAI_RESPONSE_MAX_BYTES {
        return Err("模型 API 响应内容过大".to_string());
      }
      accumulated.push_str(&delta);
    }
  }

  if accumulated.trim().is_empty() && !raw_fallback.is_empty() {
    let text_fallback = String::from_utf8_lossy(&raw_fallback);
    if let Ok(parsed) = serde_json::from_str::<Value>(text_fallback.trim()) {
      if let Some(content) = parsed
        .get("choices")
        .and_then(|c| c.get(0))
        .and_then(|c0| c0.get("message"))
        .and_then(|m| m.get("content"))
        .and_then(|v| v.as_str())
      {
        accumulated = content.to_string();
      }
    }
  }

  let final_text = accumulated.trim().to_string();
  if final_text.is_empty() {
    return Err("模型 API 未返回有效回复文本".to_string());
  }
  Ok(final_text)
}

#[cfg_attr(not(desktop), allow(dead_code))]
fn is_allowed_cli_env_key(key: &str) -> bool {
  let upper = key.to_ascii_uppercase();
  let suspicious = ["KEY", "TOKEN", "SECRET", "PASS"]
    .iter()
    .any(|needle| upper.contains(needle));
  if !suspicious
    && (upper.ends_with("_CONFIG_DIR")
      || upper.ends_with("_HOME")
      || upper.starts_with("LC_")
      || upper.starts_with("XDG_"))
  {
    return true;
  }
  matches!(
    upper.as_str(),
    "PATH"
      | "HOME"
      | "USER"
      | "LOGNAME"
      | "SHELL"
      | "LANG"
      | "TERM"
      | "TMPDIR"
      | "TMP"
      | "TEMP"
      | "USERPROFILE"
      | "APPDATA"
      | "LOCALAPPDATA"
      | "SYSTEMROOT"
      | "COMSPEC"
      | "PATHEXT"
      | "NO_COLOR"
      | "COLORTERM"
      | "HTTP_PROXY"
      | "HTTPS_PROXY"
      | "ALL_PROXY"
      | "NO_PROXY"
      | "SSL_CERT_FILE"
      | "SSL_CERT_DIR"
      | "NODE_EXTRA_CA_CERTS"
      | "REQUESTS_CA_BUNDLE"
      | "CURL_CA_BUNDLE"
      | "CLAUDE_CONFIG_DIR"
      | "CODEX_HOME"
      | "GEMINI_HOME"
      | "PROGRAMFILES"
      | "PROGRAMFILES(X86)"
      | "COMMONPROGRAMFILES"
      | "COMMONPROGRAMFILES(X86)"
      | "HOMEDRIVE"
      | "HOMEPATH"
      | "OS"
      | "WINDIR"
      | "NUMBER_OF_PROCESSORS"
      | "SYSTEMDRIVE"
      | "PROCESSOR_ARCHITECTURE"
      | "SSH_AUTH_SOCK"
      | "TZ"
      | "USERNAME"
      | "DISPLAY"
      | "WAYLAND_DISPLAY"
      | "DBUS_SESSION_BUS_ADDRESS"
      | "EDITOR"
  )
}

#[cfg(desktop)]
fn build_augmented_path() -> Option<String> {
  #[cfg(unix)]
  {
    let cur = std::env::var("PATH").unwrap_or_default();
    let home = std::env::var("HOME").unwrap_or_default();
    let mut parts: Vec<String> = if cur.is_empty() {
      Vec::new()
    } else {
      cur.split(':').map(|s| s.to_string()).collect()
    };
    let mut extras = vec![
      "/opt/homebrew/bin".to_string(),
      "/usr/local/bin".to_string(),
      "/usr/bin".to_string(),
      "/bin".to_string(),
    ];
    if !home.is_empty() {
      extras.push(format!("{home}/.local/bin"));
      extras.push(format!("{home}/.npm-global/bin"));
      extras.push(format!("{home}/.cargo/bin"));
    }
    for ex in extras {
      if !parts.iter().any(|p| p == &ex) {
        parts.push(ex);
      }
    }
    Some(parts.join(":"))
  }
  #[cfg(not(unix))]
  {
    None
  }
}

#[cfg(desktop)]
fn drain_valid_utf8_prefix(buf: &mut Vec<u8>, flush_all: bool) -> String {
  if buf.is_empty() {
    return String::new();
  }
  let mut out = String::new();
  loop {
    match std::str::from_utf8(buf) {
      Ok(s) => {
        out.push_str(s);
        buf.clear();
        break;
      }
      Err(err) => {
        let valid_up_to = err.valid_up_to();
        if valid_up_to > 0 {
          if let Ok(prefix) = std::str::from_utf8(&buf[..valid_up_to]) {
            out.push_str(prefix);
          }
          buf.drain(..valid_up_to);
        }
        if let Some(err_len) = err.error_len() {
          out.push('\u{FFFD}');
          let drop_n = err_len.min(buf.len());
          buf.drain(..drop_n);
        } else {
          if flush_all && !buf.is_empty() {
            out.push('\u{FFFD}');
            buf.clear();
          }
          break;
        }
      }
    }
  }
  out
}

#[cfg(desktop)]
enum CliStreamEvent {
  Stdout(String),
  Stderr(String),
  Finished(Result<Option<i32>, String>),
}

#[cfg(desktop)]
struct CliKillOnDropGuard(Option<std::sync::mpsc::Sender<()>>);

#[cfg(desktop)]
impl Drop for CliKillOnDropGuard {
  fn drop(&mut self) {
    if let Some(tx) = self.0.take() {
      let _ = tx.send(());
    }
  }
}

#[cfg(desktop)]
pub async fn execute_local_cli_turn<F>(
  agent: &ExternalAgentRecord,
  full_prompt: &str,
  mut on_progress: F,
) -> Result<String, String>
where
  F: FnMut(String),
{
  let (final_args, stdin_payload) = build_cli_args_and_stdin(&agent.args, full_prompt);
  let augmented_path = build_augmented_path();
  let mut cmd = Command::new(&agent.command);
  cmd.env_clear();
  for (key, value) in std::env::vars_os() {
    if key.to_str().is_some_and(is_allowed_cli_env_key) {
      cmd.env(&key, &value);
    }
  }
  cmd.args(&final_args);
  if let Some(dir) = agent.workdir.as_deref().filter(|d| !d.trim().is_empty()) {
    cmd.current_dir(dir);
  }
  if let Some(path_val) = augmented_path {
    cmd.env("PATH", path_val);
  }
  if stdin_payload.is_some() {
    cmd.stdin(Stdio::piped());
  } else {
    cmd.stdin(Stdio::null());
  }
  cmd.stdout(Stdio::piped());
  cmd.stderr(Stdio::piped());

  #[cfg(windows)]
  {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;
    cmd.creation_flags(CREATE_NO_WINDOW);
  }

  let mut child = cmd
    .spawn()
    .map_err(|e| format!("启动本地 CLI「{}」失败: {e}", agent.command))?;

  if let (Some(mut stdin_handle), Some(input_text)) = (child.stdin.take(), stdin_payload) {
    std::thread::spawn(move || {
      let _ = stdin_handle.write_all(input_text.as_bytes());
      let _ = stdin_handle.flush();
    });
  }

  let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<CliStreamEvent>();

  if let Some(mut stdout) = child.stdout.take() {
    let tx_out = tx.clone();
    std::thread::spawn(move || {
      let mut buf = [0u8; 4096];
      let mut pending: Vec<u8> = Vec::new();
      while let Ok(n) = stdout.read(&mut buf) {
        if n == 0 {
          break;
        }
        pending.extend_from_slice(&buf[..n]);
        let s = drain_valid_utf8_prefix(&mut pending, false);
        if !s.is_empty() {
          let _ = tx_out.send(CliStreamEvent::Stdout(s));
        }
      }
      let tail = drain_valid_utf8_prefix(&mut pending, true);
      if !tail.is_empty() {
        let _ = tx_out.send(CliStreamEvent::Stdout(tail));
      }
    });
  }

  if let Some(mut stderr) = child.stderr.take() {
    let tx_err = tx.clone();
    std::thread::spawn(move || {
      let mut buf = [0u8; 2048];
      let mut pending: Vec<u8> = Vec::new();
      while let Ok(n) = stderr.read(&mut buf) {
        if n == 0 {
          break;
        }
        pending.extend_from_slice(&buf[..n]);
        let s = drain_valid_utf8_prefix(&mut pending, false);
        if !s.is_empty() {
          let _ = tx_err.send(CliStreamEvent::Stderr(s));
        }
      }
      let tail = drain_valid_utf8_prefix(&mut pending, true);
      if !tail.is_empty() {
        let _ = tx_err.send(CliStreamEvent::Stderr(tail));
      }
    });
  }

  let (kill_tx, kill_rx) = std::sync::mpsc::channel::<()>();
  let _kill_guard = CliKillOnDropGuard(Some(kill_tx.clone()));
  let tx_done = tx.clone();
  drop(tx);
  std::thread::spawn(move || {
    loop {
      match child.try_wait() {
        Ok(Some(status)) => {
          let _ = tx_done.send(CliStreamEvent::Finished(Ok(status.code())));
          return;
        }
        Ok(None) => {
          if kill_rx.try_recv().is_ok() {
            let _ = child.kill();
            let _ = child.wait();
            let _ = tx_done.send(CliStreamEvent::Finished(Err(
              "本地 CLI 执行超时（120 秒）".to_string(),
            )));
            return;
          }
          std::thread::sleep(Duration::from_millis(80));
        }
        Err(err) => {
          let _ = tx_done.send(CliStreamEvent::Finished(Err(format!(
            "等待 CLI 进程退出失败: {err}"
          ))));
          return;
        }
      }
    }
  });

  let mut stdout_acc = String::new();
  let mut stderr_acc = String::new();
  let mut exit_result: Option<Result<Option<i32>, String>> = None;
  let mut last_emit = Instant::now()
    .checked_sub(Duration::from_secs(1))
    .unwrap_or_else(Instant::now);
  let deadline = tokio::time::Instant::now() + Duration::from_secs(120);

  loop {
    let remain = deadline.saturating_duration_since(tokio::time::Instant::now());
    if remain.is_zero() {
      let _ = kill_tx.send(());
      return Err("本地 CLI 执行超时（120 秒）".to_string());
    }
    match tokio::time::timeout(remain, rx.recv()).await {
      Ok(Some(CliStreamEvent::Stdout(chunk))) => {
        append_capped_str(&mut stdout_acc, &chunk, CLI_STDOUT_MAX_BYTES);
        if last_emit.elapsed() >= Duration::from_millis(180) && !stdout_acc.trim().is_empty() {
          last_emit = Instant::now();
          on_progress(stdout_acc.trim().to_string());
        }
      }
      Ok(Some(CliStreamEvent::Stderr(chunk))) => {
        append_capped_str(&mut stderr_acc, &chunk, 2048);
      }
      Ok(Some(CliStreamEvent::Finished(res))) => {
        exit_result = Some(res);
      }
      Ok(None) => break,
      Err(_) => {
        let _ = kill_tx.send(());
        return Err("本地 CLI 执行超时（120 秒）".to_string());
      }
    }
  }

  let final_out = stdout_acc.trim().to_string();
  match exit_result {
    Some(Err(timeout_err)) => Err(timeout_err),
    Some(Ok(Some(code))) if code != 0 && final_out.is_empty() => {
      let err_detail: String = stderr_acc.trim().chars().take(240).collect();
      if err_detail.is_empty() {
        Err(format!("本地 CLI 退出码 {code}，未返回内容"))
      } else {
        Err(format!("CLI 错误({code}): {err_detail}"))
      }
    }
    _ => {
      if final_out.is_empty() {
        let err_detail: String = stderr_acc.trim().chars().take(240).collect();
        if err_detail.is_empty() {
          Err("本地 CLI 未输出有效内容".to_string())
        } else {
          Err(err_detail)
        }
      } else {
        Ok(final_out)
      }
    }
  }
}

#[cfg(test)]
mod tests {
  use super::{
    build_cli_args_and_stdin, build_openai_endpoint, extract_openai_sse_delta,
    is_allowed_cli_env_key, normalize_external_agent_input, validate_openai_endpoint_url,
  };
  use crate::storage::ExternalAgentKind;

  #[test]
  fn openai_endpoint_and_sse_delta_parse_cleanly() {
    assert_eq!(
      build_openai_endpoint("https://api.deepseek.com/v1/"),
      "https://api.deepseek.com/v1/chat/completions"
    );
    assert_eq!(
      build_openai_endpoint("https://api.openai.com/v1/chat/completions"),
      "https://api.openai.com/v1/chat/completions"
    );

    let chunks = [
      "data: {\"choices\":[{\"delta\":{\"role\":\"assistant\"}}]}",
      "data: {\"choices\":[{\"delta\":{\"content\":\"Valkey-\"}}]}",
      "data: {\"choices\":[{\"delta\":{\"content\":\"9921\"}}]}",
      "data: [DONE]",
    ];
    let combined: String = chunks
      .iter()
      .filter_map(|line| extract_openai_sse_delta(line))
      .collect();
    assert_eq!(combined, "Valkey-9921");
  }

  #[test]
  fn cli_args_placeholder_or_stdin_fallback() {
    let (args1, stdin1) =
      build_cli_args_and_stdin(&["-p".into(), "{prompt}".into()], "hello world");
    assert_eq!(args1, vec!["-p", "hello world"]);
    assert_eq!(stdin1, None);

    let (args2, stdin2) = build_cli_args_and_stdin(&["exec".into()], "hello world");
    assert_eq!(args2, vec!["exec"]);
    assert_eq!(stdin2.as_deref(), Some("hello world"));
  }

  #[test]
  fn normalize_external_agent_validates_api_and_cli() {
    let bad_url = normalize_external_agent_input(
      None,
      ExternalAgentKind::OpenaiApi,
      "BadApi",
      "http://example.com/v1",
      "sk-1",
      "gpt-4o",
      "",
      vec![],
      None,
      None,
    );
    assert!(bad_url.is_err());

    let local_ok = normalize_external_agent_input(
      None,
      ExternalAgentKind::OpenaiApi,
      "LocalOllama",
      "http://127.0.0.1:11434/v1/",
      "",
      "qwen2.5",
      "",
      vec![],
      None,
      None,
    )
    .expect("localhost http should succeed");
    assert_eq!(local_ok.base_url, "http://127.0.0.1:11434/v1");

    let cli_ok = normalize_external_agent_input(
      None,
      ExternalAgentKind::LocalCli,
      "Claude Code",
      "",
      "",
      "",
      "claude",
      vec!["-p".into()],
      Some("/tmp"),
      None,
    )
    .expect("cli agent should succeed");
    assert_eq!(cli_ok.command, "claude");
    assert_eq!(cli_ok.account_key().provider_id.as_str(), "cli");
  }

  #[test]
  fn cli_env_whitelist_blocks_secret_host_variables() {
    for allowed in [
      "PATH",
      "HOME",
      "LC_ALL",
      "XDG_CONFIG_HOME",
      "SYSTEMROOT",
      "HTTP_PROXY",
      "HTTPS_PROXY",
      "ALL_PROXY",
      "NO_PROXY",
      "SSL_CERT_FILE",
      "SSL_CERT_DIR",
      "NODE_EXTRA_CA_CERTS",
      "REQUESTS_CA_BUNDLE",
      "CLAUDE_CONFIG_DIR",
      "CODEX_HOME",
      "GEMINI_HOME",
      "ProgramFiles",
      "ProgramFiles(x86)",
      "CommonProgramFiles",
      "HOMEDRIVE",
      "HOMEPATH",
      "OS",
      "windir",
      "NUMBER_OF_PROCESSORS",
      "SSH_AUTH_SOCK",
      "TZ",
      "USERNAME",
      "DISPLAY",
      "WAYLAND_DISPLAY",
      "DBUS_SESSION_BUS_ADDRESS",
      "EDITOR",
    ] {
      assert!(is_allowed_cli_env_key(allowed), "expected allowed: {allowed}");
    }
    for denied in [
      "OPENAI_API_KEY",
      "AWS_SECRET_ACCESS_KEY",
      "MAAM_SYNC_PASSPHRASE",
      "GITHUB_TOKEN",
      "ANTHROPIC_API_KEY",
      "MY_API_KEY_HOME",
      "GITHUB_TOKEN_CONFIG_DIR",
      "DB_PASSWORD_HOME",
      "LC_API_KEY",
      "XDG_ACCESS_TOKEN",
    ] {
      assert!(!is_allowed_cli_env_key(denied), "expected denied: {denied}");
    }
  }

  #[test]
  fn cli_prompt_placeholder_avoids_option_injection() {
    let (args, stdin) = build_cli_args_and_stdin(
      &["-p".into(), "{prompt}".into()],
      "--dangerously-skip-permissions do it",
    );
    assert_eq!(stdin, None);
    assert_eq!(args[0], "-p");
    assert!(args[1].starts_with(' '));
    assert!(!args[1].starts_with('-'));

    let (args2, _) = build_cli_args_and_stdin(
      &["exec".into(), "{prompt}".into()],
      "-rf /",
    );
    assert_eq!(args2, vec!["exec", "--", "-rf /"]);

    let (args3, _) = build_cli_args_and_stdin(&["--".into(), "{prompt}".into()], "-x");
    assert_eq!(args3, vec!["--", "-x"]);

    // {prompt} 非末位时不能插入 --，否则后续 --json 会被当成位置参数。
    let (args4, _) = build_cli_args_and_stdin(
      &["exec".into(), "{prompt}".into(), "--json".into()],
      "--dangerous",
    );
    assert_eq!(args4[0], "exec");
    assert!(args4[1].starts_with(' '));
    assert_eq!(args4[2], "--json");
    assert!(!args4.iter().any(|a| a == "--"));

    // 前缀嵌入 {prompt} 且 prompt 以 - 开头也必须隔离。
    let (args5, _) = build_cli_args_and_stdin(
      &["exec".into(), "{prompt} --json".into()],
      "--dangerous",
    );
    assert_eq!(args5[0], "exec");
    assert!(args5[1].starts_with(' '));
    assert!(args5[1].contains("--dangerous --json"));
  }

  #[test]
  fn openai_endpoint_blocks_metadata_and_browser_bridge_but_keeps_local_llm() {
    assert!(validate_openai_endpoint_url("https://169.254.169.254/latest").is_err());
    assert!(validate_openai_endpoint_url("http://169.254.169.254/latest").is_err());
    assert!(validate_openai_endpoint_url("https://[fe80::1]/v1").is_err());
    assert!(validate_openai_endpoint_url("http://127.0.0.1:17865/v1").is_err());
    assert!(validate_openai_endpoint_url("http://localhost:17865/v1").is_err());
    assert!(validate_openai_endpoint_url("http://[::1]:17865/v1").is_err());
    assert!(validate_openai_endpoint_url("http://127.0.0.1:17895/v1").is_err());
    assert!(validate_openai_endpoint_url("http://localhost:17895/v1").is_err());
    assert!(validate_openai_endpoint_url("http://[::1]:17895/v1").is_err());
    assert!(validate_openai_endpoint_url("http://127.0.0.1:11434/v1").is_ok());
    assert!(validate_openai_endpoint_url("http://localhost:8000/v1").is_ok());
    assert!(validate_openai_endpoint_url("https://api.deepseek.com/v1").is_ok());
  }
}
