import type Database from "bun:sqlite";

export interface BgmConfig {
  bgmAPI: string;
  bgmLain: string;
}

export function getBgmConfig(db: Database): BgmConfig {
  return db.query<BgmConfig, []>("SELECT bgmAPI, bgmLain FROM bgm_config WHERE id = 0").get()
    ?? { bgmAPI: "", bgmLain: "" };
}

export function getBgmUrls(db: Database): BgmConfig {
  const config = getBgmConfig(db);
  return {
    bgmAPI: config.bgmAPI || process.env.bgmAPI?.replace(/\/+$/, "") || "https://api.bgm.tv",
    bgmLain: config.bgmLain || process.env.bgmLain?.replace(/\/+$/, "") || "https://lain.bgm.tv",
  };
}

// An empty field removes only that override. Keep path prefixes used by reverse proxies.
export function parseProxy(value: unknown): string | undefined {
  if (typeof value !== "string") return;
  const address = value.trim();
  if (!address) return "";
  if (!/^https?:\/\/[^/]/i.test(address) || /[\s\\?#]/.test(address)) return;
  try {
    const url = new URL(address);
    if (url.username || url.password) return;
    return url.href.replace(/\/+$/, "");
  } catch {
    return;
  }
}

export function coverUrl(src: string | undefined, bgmLain: string): string {
  return src?.replace(/^https?:\/\/lain\.bgm\.tv(?=\/|$)/i, () => bgmLain) ?? "";
}
