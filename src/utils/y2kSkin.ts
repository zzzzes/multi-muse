/**
 * Multi-Muse Y2K 双轴皮肤引擎。
 * 仅负责皮肤白名单、持久化与 documentElement.dataset.skin 写入，
 * 不依赖任何后端状态，便于在桌面端、移动端与测试环境中复用。
 */

export const Y2K_SKIN_STORAGE_KEY = "multimuse_y2k_skin";

export type Y2kSkinId = "y2k-sky" | "y2k-classic" | "y2k-neon" | "y2k-farm";

export const DEFAULT_Y2K_SKIN: Y2kSkinId = "y2k-sky";

export interface Y2kSkinPreviewColors {
  title: string;
  frame: string;
  paper: string;
  side: string;
  accent: string;
  sel: string;
  text: string;
}

export interface Y2kSkinDefinition {
  id: Y2kSkinId;
  nameZh: string;
  nameEn: string;
  taglineZh: string;
  taglineEn: string;
  preview: {
    light: Y2kSkinPreviewColors;
    dark: Y2kSkinPreviewColors;
  };
}

export const Y2K_SKINS: readonly Y2kSkinDefinition[] = [
  {
    id: "y2k-sky",
    nameZh: "晴空 2008",
    nameEn: "Sky 2008",
    taglineZh: "明快天蓝玻璃窗框 · 深海靛暗色 · 暖金选中高亮",
    taglineEn: "Bright sky-blue glass frame · deep indigo dark mode · warm gold selection",
    preview: {
      light: {
        title: "#1e6fd0",
        frame: "#b8cdf0",
        paper: "#f8fbff",
        side: "#d8e9fc",
        accent: "#0d5fc9",
        sel: "#ffd166",
        text: "#0c1a31",
      },
      dark: {
        title: "#19558f",
        frame: "#1e2f4d",
        paper: "#0f1b30",
        side: "#152744",
        accent: "#72c0ff",
        sel: "#ffd166",
        text: "#edf5ff",
      },
    },
  },
  {
    id: "y2k-classic",
    nameZh: "经典 2006",
    nameEn: "Classic 2006",
    taglineZh: "高饱和网吧蓝窗框 · 纯白凹陷纸面 · 亮金选中行",
    taglineEn: "Saturated cyber-café blue frame · crisp sunken white paper · bright gold selection",
    preview: {
      light: {
        title: "#1e5be6",
        frame: "#9db8e8",
        paper: "#ffffff",
        side: "#dce6f8",
        accent: "#1546d0",
        sel: "#ffe066",
        text: "#101a30",
      },
      dark: {
        title: "#163a80",
        frame: "#223564",
        paper: "#0c1220",
        side: "#111a30",
        accent: "#76b0ff",
        sel: "#ffd44d",
        text: "#f2f6ff",
      },
    },
  },
  {
    id: "y2k-neon",
    nameZh: "午夜空间",
    nameEn: "Neon Space",
    taglineZh: "千禧空间复古紫、洋红与电光青 · 1px 虚线框细节",
    taglineEn: "Retro purple, magenta and electric cyan · 1px dashed detailing",
    preview: {
      light: {
        title: "#b233d6",
        frame: "#c9a6f0",
        paper: "#fbf5ff",
        side: "#efe2ff",
        accent: "#7a1fb5",
        sel: "#59ecff",
        text: "#241036",
      },
      dark: {
        title: "#7a1fa8",
        frame: "#2a154d",
        paper: "#10091f",
        side: "#180d30",
        accent: "#5ff5ff",
        sel: "#5ff5ff",
        text: "#f8efff",
      },
    },
  },
  {
    id: "y2k-farm",
    nameZh: "像素牧场",
    nameEn: "Pixel Garden",
    taglineZh: "青草绿、暖麦田金与复古木框",
    taglineEn: "Grass green, wheat gold and retro wooden frames",
    preview: {
      light: {
        title: "#3a7f33",
        frame: "#c9b385",
        paper: "#fffdf0",
        side: "#f1e5c8",
        accent: "#286324",
        sel: "#ffd166",
        text: "#2b2313",
      },
      dark: {
        title: "#325d28",
        frame: "#3a2f1f",
        paper: "#17140d",
        side: "#201b11",
        accent: "#b7e07a",
        sel: "#ffcf6b",
        text: "#f8f2df",
      },
    },
  },
];

const SKIN_IDS = new Set<string>(Y2K_SKINS.map((skin) => skin.id));

export function isY2kSkinId(value: unknown): value is Y2kSkinId {
  return typeof value === "string" && SKIN_IDS.has(value);
}

export function getY2kSkin(skin: Y2kSkinId): Y2kSkinDefinition {
  return Y2K_SKINS.find((item) => item.id === skin) ?? Y2K_SKINS[0];
}

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function resolveStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage) return storage;
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {
    // storage unavailable or blocked
  }
  return null;
}

/** 读取已保存的 Y2K 皮肤；非法值、空值与异常统一回落默认皮肤。 */
export function loadY2kSkin(storage?: StorageLike | null): Y2kSkinId {
  const store = resolveStorage(storage);
  if (!store) return DEFAULT_Y2K_SKIN;
  try {
    const saved = store.getItem(Y2K_SKIN_STORAGE_KEY);
    return isY2kSkinId(saved) ? saved : DEFAULT_Y2K_SKIN;
  } catch {
    return DEFAULT_Y2K_SKIN;
  }
}

/** 持久化 Y2K 皮肤；写入前再次做白名单校验，异常静默回落。 */
export function saveY2kSkin(skin: unknown, storage?: StorageLike | null): Y2kSkinId {
  const safe = isY2kSkinId(skin) ? skin : DEFAULT_Y2K_SKIN;
  const store = resolveStorage(storage);
  if (!store) return safe;
  try {
    store.setItem(Y2K_SKIN_STORAGE_KEY, safe);
  } catch {
    // ignore storage quota or privacy-mode errors
  }
  return safe;
}

/** 将皮肤写入根元素 data-skin，供 CSS 双轴主题选择器接管。 */
export function applyY2kSkin(skin: unknown): Y2kSkinId {
  const safe = isY2kSkinId(skin) ? skin : DEFAULT_Y2K_SKIN;
  if (typeof document !== "undefined" && document.documentElement) {
    document.documentElement.dataset.skin = safe;
  }
  return safe;
}

/** 按定义顺序循环切换下一套 Y2K 皮肤。 */
export function nextY2kSkin(skin: unknown): Y2kSkinId {
  const current = isY2kSkinId(skin) ? skin : DEFAULT_Y2K_SKIN;
  const idx = Y2K_SKINS.findIndex((item) => item.id === current);
  return Y2K_SKINS[(idx + 1) % Y2K_SKINS.length].id;
}

/** 读取当前语言下的皮肤名称（不依赖 i18n 模块加载顺序）。 */
export function y2kSkinName(skin: Y2kSkinId, language: "zh-CN" | "en"): string {
  const def = getY2kSkin(skin);
  return language === "en" ? def.nameEn : def.nameZh;
}
