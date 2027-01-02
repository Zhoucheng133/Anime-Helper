import type Database from "bun:sqlite";

interface BgmUrls {
  bgmAPI: string;
  bgmLain: string;
}

const official: BgmUrls = { bgmAPI: "https://api.bgm.tv", bgmLain: "https://lain.bgm.tv" };

export function getBgmConfig(db: Database) {
  const row = db.query<BgmUrls & { disableMirrors: number }, []>(
    "SELECT bgmAPI, bgmLain, disableMirrors FROM bgm_config WHERE id = 0"
  ).get();
  return {
    bgmAPI: row?.bgmAPI ?? "",
    bgmLain: row?.bgmLain ?? "",
    disableMirrors: row?.disableMirrors === 1,
  };
}

export function getBgmUrls(db: Database): BgmUrls {
  const config = getBgmConfig(db);
  if (config.disableMirrors) return official;
  return {
    bgmAPI: config.bgmAPI || process.env.bgmAPI?.replace(/\/+$/, "") || official.bgmAPI,
    bgmLain: config.bgmLain || process.env.bgmLain?.replace(/\/+$/, "") || official.bgmLain,
  };
}

// An empty field removes only that override. Keep any path prefix used by the mirror.
export function parseMirror(value: unknown): string | undefined {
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
