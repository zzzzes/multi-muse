//! 账号级环境引擎：稳定指纹派生、全帧注入脚本、出口地区对齐与 IP 判定。
//!
//! 设计原则：
//! - 指纹由 `uuid + fingerprintResetNonce` 确定性派生：跨重启稳定，只有用户点「重置指纹」
//!   才会 bump nonce 而变化，绝不在每次启动时随机。
//! - 注入脚本全部 fail-safe：任何一步异常都不能阻断页面运行。
//! - 出口地区 → 时区 / 语言映射用于「随出口自动对齐时区/语言」。

use serde::{Deserialize, Serialize};
use std::net::IpAddr;

/// FNV-1a 64-bit：与 `proxy_bridge::hash_pool_node_index` 同族，零依赖、跨平台稳定。
pub fn fnv1a64(input: &str) -> u64 {
  let mut hash: u64 = 14695981039346656037;
  for b in input.as_bytes() {
    hash ^= *b as u64;
    hash = hash.wrapping_mul(1099511628211);
  }
  hash
}

/// splitmix64：把单一 seed 扩展为互不相关的多个派生 seed。
pub fn mix64(mut x: u64) -> u64 {
  x = x.wrapping_add(0x9e37_79b9_7f4a_7c15);
  let mut z = x;
  z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
  z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
  z ^ (z >> 31)
}

fn pick<'a, T>(items: &'a [T], seed: u64) -> &'a T {
  let idx = (seed % items.len() as u64) as usize;
  &items[idx]
}

fn pick_n<T: Clone + PartialEq>(items: &[T], seed: u64, n: usize) -> Vec<T> {
  let pool = items.to_vec();
  let mut chosen = Vec::with_capacity(n);
  let mut cursor = seed;
  while chosen.len() < n && chosen.len() < pool.len() {
    let idx = (cursor % pool.len() as u64) as usize;
    let item = pool[idx].clone();
    if !chosen.iter().any(|v| v == &item) {
      chosen.push(item);
    }
    cursor = mix64(cursor);
  }
  chosen
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UaBrand {
  pub brand: String,
  pub version: String,
  #[serde(rename = "fullVersion")]
  pub full_version: String,
}

/// 账号稳定指纹档案（对前端展示 + 注入脚本共用）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FingerprintProfile {
  /// 16 位十六进制，展示与调试用；脚本里用于标记已注入。
  pub seed: String,
  pub canvas_seed: u32,
  pub audio_seed: u32,
  pub webgl_vendor: String,
  pub webgl_renderer: String,
  pub fonts: Vec<String>,
  pub hardware_concurrency: u8,
  pub device_memory: u8,
  pub screen_width: u16,
  pub screen_height: u16,
  pub color_depth: u8,
  pub device_pixel_ratio: u8,
  pub user_agent: String,
  pub ua_platform: String,
  pub ua_platform_label: String,
  pub ua_platform_version: String,
  pub ua_architecture: String,
  pub ua_bitness: String,
  pub ua_full_version: String,
  pub ua_brands: Vec<UaBrand>,
  /// 是否在 JS 中覆写 navigator.userAgent / userAgentData（macOS 已由 WebView 设置 Safari UA）。
  pub override_ua: bool,
  /// 推导该档案时使用的平台（用户界面展示 / 调试）。
  pub platform: String,
}

const FONT_POOL: &[&str] = &[
  "Arial",
  "Helvetica",
  "Times New Roman",
  "Courier New",
  "Verdana",
  "Georgia",
  "SF Pro Text",
  "PingFang SC",
  "Hiragino Sans GB",
  "Segoe UI",
  "Microsoft YaHei",
  "Tahoma",
];

const MAC_WEBGL: &[(&str, &str)] = &[
  ("Apple Inc.", "Apple GPU"),
  ("Apple Inc.", "Apple M1"),
  ("Apple Inc.", "Apple M2"),
  ("Apple Inc.", "Apple M3"),
];

const WIN_WEBGL: &[(&str, &str)] = &[
  (
    "Google Inc. (NVIDIA)",
    "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)",
  ),
  (
    "Google Inc. (Intel)",
    "ANGLE (Intel, Intel(R) UHD Graphics 630 Direct3D11 vs_5_0 ps_5_0, D3D11)",
  ),
  (
    "Google Inc. (AMD)",
    "ANGLE (AMD, AMD Radeon RX 6600 Direct3D11 vs_5_0 ps_5_0, D3D11)",
  ),
];

const MAC_SCREENS: &[(u16, u16)] = &[(1440, 900), (1512, 982), (1728, 1117), (2560, 1440)];
const WIN_SCREENS: &[(u16, u16)] = &[(1366, 768), (1536, 864), (1920, 1080), (2560, 1440)];
const CONCURRENCY: &[u8] = &[4, 6, 8, 10, 12, 16];
const MEMORY: &[u8] = &[4, 8];

pub const WINDOWS_EDGE_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0";

/// 按账号 UUID 与重置 nonce 派生稳定指纹档案。
pub fn fingerprint_profile_for(
  uuid: &str,
  reset_nonce: u64,
  platform: &str,
) -> FingerprintProfile {
  let seed_base = fnv1a64(&format!("maam-fp-v1:{uuid}:{reset_nonce}"));
  let s_canvas = mix64(seed_base ^ 0x1111_2222_3333_4444);
  let s_audio = mix64(seed_base ^ 0x5555_6666_7777_8888);
  let s_webgl = mix64(seed_base ^ 0x9999_aaaa_bbbb_cccc);
  let s_fonts = mix64(seed_base ^ 0xdddd_eeee_ffff_0001);
  let hw = mix64(seed_base ^ 0x0f0f_0f0f_1234_5678);
  let screen = mix64(seed_base ^ 0x2222_4444_6666_8888);
  let is_mac = platform == "macos";
  let is_windows = platform == "windows";
  let (gl_vendor, gl_renderer) = if is_windows {
    *pick(WIN_WEBGL, s_webgl)
  } else {
    *pick(MAC_WEBGL, s_webgl)
  };
  let (screen_w, screen_h) = if is_windows {
    *pick(WIN_SCREENS, screen)
  } else {
    *pick(MAC_SCREENS, screen)
  };
  let font_count = 4 + (mix64(s_fonts) % 3) as usize; // 4..=6
  let fonts: Vec<String> = pick_n(FONT_POOL, s_fonts, font_count)
    .into_iter()
    .map(ToString::to_string)
    .collect();
  let (user_agent, ua_platform, ua_platform_label, ua_platform_version, ua_arch, ua_bitness, ua_full_version, brands) =
    if is_windows {
      (
        WINDOWS_EDGE_UA.to_string(),
        "Win32".to_string(),
        "Windows".to_string(),
        "10.0.0".to_string(),
        "x86".to_string(),
        "64".to_string(),
        "131.0.2903.86".to_string(),
        vec![
          UaBrand {
            brand: "Not_A Brand".into(),
            version: "24".into(),
            full_version: "24.0.0.0".into(),
          },
          UaBrand {
            brand: "Chromium".into(),
            version: "131".into(),
            full_version: "131.0.6778.86".into(),
          },
          UaBrand {
            brand: "Microsoft Edge".into(),
            version: "131".into(),
            full_version: "131.0.2903.86".into(),
          },
        ],
      )
    } else {
      (
        crate::platform::macos_safari_user_agent().to_string(),
        "MacIntel".to_string(),
        "macOS".to_string(),
        "14.5.0".to_string(),
        "arm".to_string(),
        "64".to_string(),
        "18.3".to_string(),
        vec![
          UaBrand {
            brand: "Not)A;Brand".into(),
            version: "99".into(),
            full_version: "99.0.0.0".into(),
          },
          UaBrand {
            brand: "Safari".into(),
            version: "18".into(),
            full_version: "18.3".into(),
          },
        ],
      )
    };
  FingerprintProfile {
    seed: format!("{seed_base:016x}"),
    canvas_seed: (s_canvas & 0xffff_ffff) as u32,
    audio_seed: (s_audio & 0xffff_ffff) as u32,
    webgl_vendor: gl_vendor.to_string(),
    webgl_renderer: gl_renderer.to_string(),
    fonts,
    hardware_concurrency: *pick(CONCURRENCY, hw),
    device_memory: *pick(MEMORY, mix64(hw)),
    screen_width: screen_w,
    screen_height: screen_h,
    color_depth: 24,
    device_pixel_ratio: if is_windows { 1 } else { 2 },
    user_agent,
    ua_platform,
    ua_platform_label,
    ua_platform_version,
    ua_architecture: ua_arch,
    ua_bitness,
    ua_full_version,
    ua_brands: brands,
    override_ua: is_mac,
    platform: if is_windows {
      "windows".to_string()
    } else {
      "macos".to_string()
    },
  }
}

/// 生成全帧（含 iframe / 弹窗）注入的稳定指纹脚本。
/// 覆盖：canvas / WebGL vendor-renderer / audio / 字体 / hardwareConcurrency /
/// deviceMemory / screen / devicePixelRatio / UA 与 Client Hints 自洽。
pub fn build_fingerprint_init_js(profile: &FingerprintProfile) -> String {
  let json = serde_json::to_string(profile).unwrap_or_else(|_| "{}".to_string());
  FINGERPRINT_JS_TEMPLATE.replace("__MAAM_FP_JSON__", &json)
}

const FINGERPRINT_JS_TEMPLATE: &str = r#"(() => {
  try {
    const P = __MAAM_FP_JSON__;
    if (!P || !P.seed || window.__maamFingerprintSeed === P.seed) return;
    window.__maamFingerprintSeed = P.seed;
    const define = (obj, prop, getter) => {
      try { Object.defineProperty(obj, prop, { configurable: true, enumerable: true, get: getter }); } catch (_) {}
    };
    define(navigator, 'hardwareConcurrency', () => P.hardwareConcurrency);
    define(navigator, 'deviceMemory', () => P.deviceMemory);
    define(navigator, 'platform', () => P.uaPlatform);
    try { Object.defineProperty(window, 'devicePixelRatio', { configurable: true, get: () => P.devicePixelRatio }); } catch (_) {}
    try {
      const dims = [
        ['width', P.screenWidth], ['height', P.screenHeight],
        ['availWidth', P.screenWidth], ['availHeight', Math.max(480, P.screenHeight - 80)],
        ['colorDepth', P.colorDepth], ['pixelDepth', P.colorDepth]
      ];
      for (const pair of dims) {
        try { Object.defineProperty(window.screen, pair[0], { configurable: true, enumerable: true, get: () => pair[1] }); } catch (_) {}
      }
    } catch (_) {}
    if (P.overrideUa) {
      define(navigator, 'userAgent', () => P.userAgent);
      define(navigator, 'appVersion', () => String(P.userAgent).replace(/^Mozilla\//, ''));
      try {
        const brands = (P.uaBrands || []).map((b) => ({ brand: b.brand, version: b.version }));
        const fullVersionList = (P.uaBrands || []).map((b) => ({ brand: b.brand, version: b.fullVersion }));
        const highEntropy = async () => ({
          brands, fullVersionList, mobile: false, platform: P.uaPlatformLabel,
          platformVersion: P.uaPlatformVersion, architecture: P.uaArchitecture,
          bitness: P.uaBitness, model: '', uaFullVersion: P.uaFullVersion, wow64: false
        });
        const uad = {
          brands, mobile: false, platform: P.uaPlatformLabel,
          getHighEntropyValues: highEntropy,
          toJSON() { return { brands, mobile: false, platform: P.uaPlatformLabel }; }
        };
        define(navigator, 'userAgentData', () => uad);
      } catch (_) {}
    }
    const hash32 = (n) => {
      let x = n >>> 0;
      x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
      return x >>> 0;
    };
    const nativeGetImageData = window.CanvasRenderingContext2D && CanvasRenderingContext2D.prototype.getImageData;
    const nudgePixels = (data, seed) => {
      try {
        if (!data || !data.length) return;
        const step = Math.max(4, Math.floor(data.length / 24) & ~3);
        let x = seed >>> 0;
        for (let i = 0; i < data.length; i += step) {
          x = hash32(x + i);
          if ((i & 3) !== 3) {
            const delta = (x & 1) ? 1 : -1;
            const v = data[i] + delta;
            data[i] = v < 0 ? 0 : v > 255 ? 255 : v;
          }
        }
      } catch (_) {}
    };
    try {
      if (nativeGetImageData && !nativeGetImageData.__maamFp) {
        const wrappedGet = function () {
          const out = nativeGetImageData.apply(this, arguments);
          try { nudgePixels(out.data, P.canvasSeed); } catch (_) {}
          return out;
        };
        wrappedGet.__maamFp = true;
        CanvasRenderingContext2D.prototype.getImageData = wrappedGet;
      }
    } catch (_) {}
    try {
      const nativeToDataURL = HTMLCanvasElement.prototype.toDataURL;
      const nativeToBlob = HTMLCanvasElement.prototype.toBlob;
      const noisyCopy = (canvas) => {
        try {
          const w = canvas.width, h = canvas.height;
          if (!w || !h || w > 4096 || h > 4096) return canvas;
          const copy = document.createElement('canvas');
          copy.width = w; copy.height = h;
          const ctx = copy.getContext('2d');
          if (!ctx) return canvas;
          ctx.drawImage(canvas, 0, 0);
          const img = ctx.getImageData(0, 0, w, h);
          nudgePixels(img.data, P.canvasSeed);
          ctx.putImageData(img, 0, 0);
          return copy;
        } catch (_) { return canvas; }
      };
      if (nativeToDataURL && !nativeToDataURL.__maamFp) {
        const wrappedToDataURL = function () {
          let target = this;
          try { target = noisyCopy(this); } catch (_) { target = this; }
          try { return nativeToDataURL.apply(target, arguments); } catch (_) { return nativeToDataURL.apply(this, arguments); }
        };
        wrappedToDataURL.__maamFp = true;
        HTMLCanvasElement.prototype.toDataURL = wrappedToDataURL;
      }
      if (nativeToBlob && !nativeToBlob.__maamFp) {
        const wrappedToBlob = function () {
          let target = this;
          try { target = noisyCopy(this); } catch (_) { target = this; }
          try { return nativeToBlob.apply(target, arguments); } catch (_) { return nativeToBlob.apply(this, arguments); }
        };
        wrappedToBlob.__maamFp = true;
        HTMLCanvasElement.prototype.toBlob = wrappedToBlob;
      }
    } catch (_) {}
    const patchGl = (Ctor) => {
      try {
        if (!Ctor || !Ctor.prototype || !Ctor.prototype.getParameter) return;
        const native = Ctor.prototype.getParameter;
        if (native.__maamFp) return;
        const wrapped = function (p) {
          if (p === 37445) return P.webglVendor;
          if (p === 37446) return P.webglRenderer;
          return native.apply(this, arguments);
        };
        wrapped.__maamFp = true;
        Ctor.prototype.getParameter = wrapped;
      } catch (_) {}
    };
    patchGl(window.WebGLRenderingContext);
    patchGl(window.WebGL2RenderingContext);
    try {
      const audioProto = window.AudioBuffer && AudioBuffer.prototype;
      const nativeGetChannelData = audioProto && audioProto.getChannelData;
      if (nativeGetChannelData && !nativeGetChannelData.__maamFp) {
        const wrappedAudio = function () {
          const data = nativeGetChannelData.apply(this, arguments);
          try {
            let x = P.audioSeed >>> 0;
            const limit = Math.min(data.length, 96);
            for (let i = 0; i < limit; i++) {
              x = hash32(x + i);
              const delta = ((x % 2001) - 1000) * 1e-9;
              const next = data[i] + delta;
              if (Number.isFinite(next)) data[i] = next;
            }
          } catch (_) {}
          return data;
        };
        wrappedAudio.__maamFp = true;
        audioProto.getChannelData = wrappedAudio;
      }
    } catch (_) {}
    try {
      const fontsSet = document.fonts;
      if (fontsSet && typeof fontsSet.check === 'function' && !fontsSet.check.__maamFp) {
        const nativeCheck = fontsSet.check.bind(fontsSet);
        const wrappedCheck = function (font, text) {
          try {
            const f = String(font || '').toLowerCase();
            if ((P.fonts || []).some((name) => f.indexOf(String(name).toLowerCase()) >= 0)) return true;
          } catch (_) {}
          return nativeCheck(font, text);
        };
        wrappedCheck.__maamFp = true;
        document.fonts.check = wrappedCheck;
      }
    } catch (_) {}
  } catch (_) {}
})();"#;


/// 账号当前生效代理模式的归一化文本（旧数据缺省时按 proxyPoolId / proxyUrl 推导）。
pub fn effective_proxy_mode(pool_id: Option<&str>, proxy_url: Option<&str>, stored: Option<&str>) -> String {
  crate::storage::normalize_account_proxy_mode(stored, pool_id, proxy_url)
}

/// 测活/保存门禁用的配置指纹：同一账号同一组代理参数得到同一 token。
pub fn proxy_config_fingerprint(
  provider_id: &str,
  uuid: &str,
  mode: &str,
  proxy_url: &str,
  pool_id: &str,
  pool_node_id: &str,
  via_relay: bool,
) -> String {
  let key = format!(
    "maam-proxy-v1|{provider_id}|{uuid}|{}|{}|{}|{}|{via_relay}",
    mode.trim().to_ascii_lowercase(),
    proxy_url.trim(),
    pool_id.trim(),
    pool_node_id.trim()
  );
  format!("{:016x}{:016x}", fnv1a64(&key), fnv1a64(&format!("salt:{key}")))
}

/// 当前系统时区（尽力而为：TZ 环境变量 → /etc/localtime 链接 → UTC）。
pub fn system_timezone() -> String {
  if let Ok(tz) = std::env::var("TZ") {
    let tz = tz.trim().trim_start_matches(':');
    if !tz.is_empty() && tz.contains('/') {
      return tz.to_string();
    }
  }
  #[cfg(unix)]
  {
    if let Ok(path) = std::fs::read_link("/etc/localtime") {
      let text = path.to_string_lossy();
      if let Some(idx) = text.find("zoneinfo/") {
        let tz = &text[idx + "zoneinfo/".len()..];
        if !tz.is_empty() && tz.contains('/') && !tz.contains("..") {
          return tz.to_string();
        }
      }
    }
  }
  "UTC".to_string()
}

/// 当前系统语言（LANG / LC_ALL → en-US）。
pub fn system_locale() -> String {
  for key in ["LC_ALL", "LC_MESSAGES", "LANG"] {
    if let Ok(raw) = std::env::var(key) {
      let clean = raw.split('.').next().unwrap_or("").replace('_', "-");
      if crate::platform::parse_account_locale(&clean).ok().flatten().is_some() {
        return clean;
      }
    }
  }
  "en-US".to_string()
}

/// 出口地区（ipinfo 风格 `US · Los Angeles` / `HK` / 国家名）→ 时区 + 区域语言。
pub fn timezone_locale_for_region(region: &str) -> Option<(&'static str, &'static str)> {
  let first = region
    .trim()
    .split(['·', ',', '|', '/', '(', ')'])
    .next()
    .unwrap_or("")
    .trim();
  if first.is_empty() {
    return None;
  }
  let upper = first.to_ascii_uppercase();
  if upper.len() == 2 {
    return match upper.as_str() {
      "HK" => Some(("Asia/Hong_Kong", "zh-HK")),
      "MO" => Some(("Asia/Macau", "zh-MO")),
      "TW" => Some(("Asia/Taipei", "zh-TW")),
      "CN" => Some(("Asia/Shanghai", "zh-CN")),
      "JP" => Some(("Asia/Tokyo", "ja-JP")),
      "KR" => Some(("Asia/Seoul", "ko-KR")),
      "SG" => Some(("Asia/Singapore", "en-SG")),
      "MY" => Some(("Asia/Kuala_Lumpur", "ms-MY")),
      "TH" => Some(("Asia/Bangkok", "th-TH")),
      "VN" => Some(("Asia/Ho_Chi_Minh", "vi-VN")),
      "ID" => Some(("Asia/Jakarta", "id-ID")),
      "PH" => Some(("Asia/Manila", "en-PH")),
      "IN" => Some(("Asia/Kolkata", "en-IN")),
      "TR" => Some(("Europe/Istanbul", "tr-TR")),
      "RU" => Some(("Europe/Moscow", "ru-RU")),
      "US" => Some(("America/Los_Angeles", "en-US")),
      "CA" => Some(("America/Toronto", "en-CA")),
      "MX" => Some(("America/Mexico_City", "es-MX")),
      "BR" => Some(("America/Sao_Paulo", "pt-BR")),
      "AR" => Some(("America/Argentina/Buenos_Aires", "es-AR")),
      "GB" | "UK" => Some(("Europe/London", "en-GB")),
      "IE" => Some(("Europe/Dublin", "en-IE")),
      "DE" => Some(("Europe/Berlin", "de-DE")),
      "FR" => Some(("Europe/Paris", "fr-FR")),
      "NL" => Some(("Europe/Amsterdam", "nl-NL")),
      "BE" => Some(("Europe/Brussels", "nl-BE")),
      "CH" => Some(("Europe/Zurich", "de-CH")),
      "AT" => Some(("Europe/Vienna", "de-AT")),
      "ES" => Some(("Europe/Madrid", "es-ES")),
      "IT" => Some(("Europe/Rome", "it-IT")),
      "PT" => Some(("Europe/Lisbon", "pt-PT")),
      "SE" => Some(("Europe/Stockholm", "sv-SE")),
      "NO" => Some(("Europe/Oslo", "nb-NO")),
      "DK" => Some(("Europe/Copenhagen", "da-DK")),
      "FI" => Some(("Europe/Helsinki", "fi-FI")),
      "PL" => Some(("Europe/Warsaw", "pl-PL")),
      "CZ" => Some(("Europe/Prague", "cs-CZ")),
      "AU" => Some(("Australia/Sydney", "en-AU")),
      "NZ" => Some(("Pacific/Auckland", "en-NZ")),
      "AE" => Some(("Asia/Dubai", "ar-AE")),
      "IL" => Some(("Asia/Jerusalem", "he-IL")),
      "ZA" => Some(("Africa/Johannesburg", "en-ZA")),
      "EG" => Some(("Africa/Cairo", "ar-EG")),
      "NG" => Some(("Africa/Lagos", "en-NG")),
      _ => None,
    };
  }
  let lower = first.to_ascii_lowercase();
  match lower.as_str() {
    "hong kong" => Some(("Asia/Hong_Kong", "zh-HK")),
    "macau" | "macao" => Some(("Asia/Macau", "zh-MO")),
    "taiwan" => Some(("Asia/Taipei", "zh-TW")),
    "china" => Some(("Asia/Shanghai", "zh-CN")),
    "japan" => Some(("Asia/Tokyo", "ja-JP")),
    "south korea" | "korea" => Some(("Asia/Seoul", "ko-KR")),
    "singapore" => Some(("Asia/Singapore", "en-SG")),
    "united states" | "usa" | "america" => Some(("America/Los_Angeles", "en-US")),
    "united kingdom" | "england" | "britain" => Some(("Europe/London", "en-GB")),
    "germany" => Some(("Europe/Berlin", "de-DE")),
    "france" => Some(("Europe/Paris", "fr-FR")),
    "netherlands" => Some(("Europe/Amsterdam", "nl-NL")),
    "canada" => Some(("America/Toronto", "en-CA")),
    "australia" => Some(("Australia/Sydney", "en-AU")),
    "india" => Some(("Asia/Kolkata", "en-IN")),
    "brazil" => Some(("America/Sao_Paulo", "pt-BR")),
    _ => None,
  }
}

/// 从出口地区文本提取 2 字母国家码（大写），便于列表展示 / 对比。
#[cfg_attr(not(test), allow(dead_code))]
pub fn region_country_code(region: &str) -> Option<String> {
  let first = region
    .trim()
    .split(['·', ',', '|', '/', '(', ')'])
    .next()?
    .trim();
  if first.len() == 2 && first.bytes().all(|b| b.is_ascii_alphabetic()) {
    return Some(first.to_ascii_uppercase());
  }
  None
}

/// 是否属于内网 / 本机 / 保留地址（代理出口出现这类地址即视为泄漏或配置错误）。
pub fn is_private_or_local_ip(raw: &str) -> bool {
  let Ok(ip) = raw.trim().parse::<IpAddr>() else {
    return false;
  };
  match ip {
    IpAddr::V4(v4) => {
      v4.is_loopback()
        || v4.is_private()
        || v4.is_link_local()
        || v4.is_broadcast()
        || v4.is_unspecified()
        || v4.octets()[0] == 100 && (64..=127).contains(&v4.octets()[1])
    }
    IpAddr::V6(v6) => {
      v6.is_loopback()
        || v6.is_unspecified()
        || (v6.segments()[0] & 0xfe00) == 0xfc00
        || (v6.segments()[0] & 0xffc0) == 0xfe80
        || v6.to_ipv4_mapped().is_some_and(|v4| {
          v4.is_loopback() || v4.is_private() || v4.is_link_local()
        })
    }
  }
}

#[cfg_attr(not(test), allow(dead_code))]
pub fn is_ipv6_literal(raw: &str) -> bool {
  matches!(raw.trim().parse::<IpAddr>(), Ok(IpAddr::V6(_)))
}

/// 代理协议标签（用于测活报告 / 环境面板展示）。
pub fn proxy_protocol_label(raw_proxy: &str) -> String {
  let trimmed = raw_proxy.trim();
  if trimmed.is_empty() {
    return "system".to_string();
  }
  let lower = trimmed.to_ascii_lowercase();
  if lower.starts_with("socks5h://") {
    return "socks5h".to_string();
  }
  if lower.starts_with("socks5://") || lower.starts_with("socks://") || lower.starts_with("socket5://") {
    return "socks5".to_string();
  }
  if lower.starts_with("https://") {
    return "https".to_string();
  }
  if lower.starts_with("http://") {
    return "http".to_string();
  }
  "http".to_string()
}

/// 从代理 URL（含凭据）提取协议，用于测活结果回传。
pub fn proxy_protocol_from_url(parsed: &Option<url::Url>) -> String {
  match parsed {
    Some(url) => match url.scheme() {
      "socks5" => "socks5".to_string(),
      "socks5h" => "socks5h".to_string(),
      "https" => "https".to_string(),
      _ => "http".to_string(),
    },
    None => "system".to_string(),
  }
}

/// 取代理地址的出口地区对应时区与语言（无匹配返回 None）。
pub fn alignment_for_region(region: Option<&str>) -> Option<(&'static str, &'static str)> {
  region.and_then(timezone_locale_for_region)
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn fingerprint_is_stable_across_calls_and_changes_only_with_nonce() {
    let a1 = fingerprint_profile_for("11111111-1111-4111-8111-111111111111", 0, "macos");
    let a2 = fingerprint_profile_for("11111111-1111-4111-8111-111111111111", 0, "macos");
    assert_eq!(a1, a2, "same uuid + nonce must derive identical profile");
    let b = fingerprint_profile_for("11111111-1111-4111-8111-111111111111", 1, "macos");
    assert_ne!(a1.seed, b.seed, "reset nonce must rotate the fingerprint seed");
    let other = fingerprint_profile_for("22222222-2222-4222-8222-222222222222", 0, "macos");
    assert_ne!(a1.seed, other.seed, "different accounts get different profiles");
    assert_eq!(a1.ua_platform, "MacIntel");
    assert!(a1.user_agent.contains("Safari/605.1.15"));
    assert!(!a1.fonts.is_empty() && a1.fonts.len() <= 6);
    assert!(CONCURRENCY.contains(&a1.hardware_concurrency));
    assert!(a1.device_pixel_ratio == 2);
  }

  #[test]
  fn windows_profile_is_self_consistent_with_edge_identity() {
    let p = fingerprint_profile_for("33333333-3333-4333-8333-333333333333", 7, "windows");
    assert_eq!(p.ua_platform, "Win32");
    assert_eq!(p.ua_platform_label, "Windows");
    assert!(p.user_agent.contains("Edg/"));
    assert!(p.ua_brands.iter().any(|b| b.brand == "Microsoft Edge"));
    assert_eq!(p.device_pixel_ratio, 1);
    assert!(!p.override_ua);
    let p2 = fingerprint_profile_for("33333333-3333-4333-8333-333333333333", 7, "windows");
    assert_eq!(p, p2);
  }

  #[test]
  fn fingerprint_script_is_fail_safe_and_embeds_profile() {
    let p = fingerprint_profile_for("44444444-4444-4444-8444-444444444444", 0, "macos");
    let js = build_fingerprint_init_js(&p);
    assert!(js.contains("__maamFingerprintSeed"));
    assert!(js.contains(&p.webgl_renderer.replace('\\', "\\\\")));
    assert!(js.contains("37445") && js.contains("37446"));
    assert!(js.contains("getImageData") && js.contains("toDataURL"));
    assert!(js.contains("hardwareConcurrency") && js.contains("deviceMemory"));
    assert!(js.contains("userAgentData") && js.contains("getHighEntropyValues"));
    assert!(js.contains("AudioBuffer"));
    assert!(!js.contains("__MAAM_FP_JSON__"));
    // 没有把重置 nonce 之外的运行期随机值放进脚本
    let js2 = build_fingerprint_init_js(&p);
    assert_eq!(js, js2);
  }

  #[test]
  fn region_alignment_maps_common_exit_regions() {
    assert_eq!(
      timezone_locale_for_region("HK · Hong Kong"),
      Some(("Asia/Hong_Kong", "zh-HK"))
    );
    assert_eq!(
      timezone_locale_for_region("JP · Tokyo"),
      Some(("Asia/Tokyo", "ja-JP"))
    );
    assert_eq!(
      timezone_locale_for_region("US · Los Angeles"),
      Some(("America/Los_Angeles", "en-US"))
    );
    assert_eq!(
      timezone_locale_for_region("United States"),
      Some(("America/Los_Angeles", "en-US"))
    );
    assert_eq!(
      timezone_locale_for_region("SG"),
      Some(("Asia/Singapore", "en-SG"))
    );
    assert_eq!(timezone_locale_for_region("Unknownland"), None);
    assert_eq!(timezone_locale_for_region(""), None);
    assert_eq!(region_country_code("HK · Hong Kong"), Some("HK".to_string()));
    assert_eq!(region_country_code("Hong Kong"), None);
  }

  #[test]
  fn private_and_reserved_ips_are_detected() {
    for ip in [
      "127.0.0.1",
      "10.1.2.3",
      "172.16.0.9",
      "192.168.1.2",
      "169.254.10.10",
      "100.64.0.1",
      "::1",
      "fc00::1",
      "fe80::1",
      "::ffff:127.0.0.1",
    ] {
      assert!(is_private_or_local_ip(ip), "{ip} should be treated as local");
    }
    for ip in ["1.1.1.1", "103.75.20.21", "2606:4700:4700::1111"] {
      assert!(!is_private_or_local_ip(ip), "{ip} is a public exit");
    }
    assert!(!is_private_or_local_ip("not-an-ip"));
    assert!(is_ipv6_literal("2606:4700:4700::1111"));
    assert!(!is_ipv6_literal("1.1.1.1"));
  }

  #[test]
  fn proxy_config_fingerprint_is_deterministic_and_sensitive_to_route_changes() {
    let a = proxy_config_fingerprint("muse", "u1", "pool", "", "pool-a", "node-1", false);
    let b = proxy_config_fingerprint("muse", "u1", "pool", "", "pool-a", "node-1", false);
    assert_eq!(a, b);
    assert_eq!(a.len(), 32);
    assert_ne!(a, proxy_config_fingerprint("muse", "u1", "pool", "", "pool-a", "node-2", false));
    assert_ne!(a, proxy_config_fingerprint("muse", "u2", "pool", "", "pool-a", "node-1", false));
    assert_ne!(a, proxy_config_fingerprint("muse", "u1", "manual", "http://1.2.3.4:8080", "", "", false));
  }

  #[test]
  fn system_alignment_helpers_return_non_empty_values() {
    assert!(!system_timezone().is_empty());
    assert!(!system_locale().is_empty());
    assert_eq!(effective_proxy_mode(Some("p"), None, None), "pool");
    assert_eq!(effective_proxy_mode(None, Some("http://1.1.1.1:80"), None), "manual");
    assert_eq!(effective_proxy_mode(None, None, None), "system");
    assert_eq!(effective_proxy_mode(Some("p"), Some("http://1.1.1.1:80"), Some("manual")), "manual");
  }

  #[test]
  fn protocol_labels_cover_supported_proxy_schemes() {
    assert_eq!(proxy_protocol_label(""), "system");
    assert_eq!(proxy_protocol_label("http://u:pass@1.1.1.1:8080"), "http");
    assert_eq!(proxy_protocol_label("https://u:pass@1.1.1.1:8443"), "https");
    assert_eq!(proxy_protocol_label("socks5://u:pass@1.1.1.1:1080"), "socks5");
    assert_eq!(proxy_protocol_label("socks5h://1.2.3.4:1080"), "socks5h");
    assert_eq!(proxy_protocol_label("socket5://1.2.3.4:1080"), "socks5");
    let parsed = crate::platform::parse_account_proxy("socks5://u:pass@1.1.1.1:1080").ok().flatten();
    assert_eq!(proxy_protocol_from_url(&parsed), "socks5");
    assert_eq!(proxy_protocol_from_url(&None), "system");
  }
}
