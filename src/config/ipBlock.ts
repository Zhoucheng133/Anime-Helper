import Database from "bun:sqlite";

/** 登录失败统计窗口（10 分钟） */
export const LOGIN_FAIL_WINDOW_MS = 10 * 60 * 1000;
/** 触发封锁后的封禁时长（10 分钟） */
export const LOGIN_BLOCK_MS = 10 * 60 * 1000;
/** 连续失败多少次后封锁 */
export const LOGIN_MAX_FAILS = 5;
/** 定期清理失效记录的间隔（10 分钟） */
export const IP_BLOCK_CLEANUP_INTERVAL_MS = 10 * 60 * 1000;

export interface IpBlockRow {
  ip: string;
  fail_count: number;
  first_fail_at: number;
  last_fail_at: number;
  blocked_until: number;
}

export interface IpBlockState {
  blocked: boolean;
  /** 距离解封还剩多少毫秒，未封禁时为 0 */
  retryAfterMs: number;
}

interface RequestServer {
  requestIP(request: Request): { address: string } | null;
}

/**
 * 基于 IP 的登录失败封锁器。
 *
 * 规则：
 * - 同一个 IP 在 10 分钟窗口内连续失败 5 次后封锁 10 分钟；
 * - 封锁期间直接拒绝登录，不再累计失败次数；
 * - 登录成功后清空该 IP 的失败记录；
 * - 超过 first_fail_at + 10 分钟（或封禁已结束）后的下一次失败视为新一轮统计。
 */
export class IpBlocker {
  private db: Database;
  private cleanupTimer: ReturnType<typeof setInterval> | null = null;

  constructor(db: Database) {
    this.db = db;
  }

  /** 检查该 IP 当前是否处于封禁状态 */
  check(ip: string): IpBlockState {
    if (!ip) {
      return { blocked: false, retryAfterMs: 0 };
    }

    const row = this.db
      .prepare("SELECT blocked_until FROM ip_block WHERE ip = ?")
      .get(ip) as { blocked_until: number } | null;

    if (!row) {
      return { blocked: false, retryAfterMs: 0 };
    }

    const retryAfterMs = row.blocked_until - Date.now();
    if (retryAfterMs > 0) {
      return { blocked: true, retryAfterMs };
    }

    return { blocked: false, retryAfterMs: 0 };
  }

  /** 记录一次登录失败，返回记录后的封锁状态 */
  recordFailure(ip: string): IpBlockState {
    if (!ip) {
      return { blocked: false, retryAfterMs: 0 };
    }

    const now = Date.now();
    const row = this.db
      .prepare(
        "SELECT fail_count, first_fail_at, blocked_until FROM ip_block WHERE ip = ?"
      )
      .get(ip) as Pick<
      IpBlockRow,
      "fail_count" | "first_fail_at" | "blocked_until"
    > | null;

    // 第一次失败
    if (!row) {
      this.db
        .prepare(
          `INSERT INTO ip_block (ip, fail_count, first_fail_at, last_fail_at, blocked_until)
           VALUES (?, 1, ?, ?, 0)`
        )
        .run(ip, now, now);
      return { blocked: false, retryAfterMs: 0 };
    }

    // 已在封禁中，正常流程不会走到这里，做个兜底
    if (row.blocked_until > now) {
      return { blocked: true, retryAfterMs: row.blocked_until - now };
    }

    // 封禁已结束，或者已经超出首次失败的 10 分钟统计窗口，开启新一轮
    const blockExpired = row.blocked_until > 0 && row.blocked_until <= now;
    const windowExpired = now - row.first_fail_at >= LOGIN_FAIL_WINDOW_MS;
    if (blockExpired || windowExpired) {
      this.db
        .prepare(
          `UPDATE ip_block
           SET fail_count = 1, first_fail_at = ?, last_fail_at = ?, blocked_until = 0
           WHERE ip = ?`
        )
        .run(now, now, ip);
      return { blocked: false, retryAfterMs: 0 };
    }

    const failCount = row.fail_count + 1;
    if (failCount >= LOGIN_MAX_FAILS) {
      const blockedUntil = now + LOGIN_BLOCK_MS;
      this.db
        .prepare(
          `UPDATE ip_block
           SET fail_count = ?, last_fail_at = ?, blocked_until = ?
           WHERE ip = ?`
        )
        .run(failCount, now, blockedUntil, ip);
      return { blocked: true, retryAfterMs: LOGIN_BLOCK_MS };
    }

    this.db
      .prepare(
        `UPDATE ip_block
         SET fail_count = ?, last_fail_at = ?
         WHERE ip = ?`
      )
      .run(failCount, now, ip);
    return { blocked: false, retryAfterMs: 0 };
  }

  /** 登录成功后清空该 IP 的失败记录 */
  recordSuccess(ip: string): void {
    if (!ip) return;
    this.db.prepare("DELETE FROM ip_block WHERE ip = ?").run(ip);
  }

  /** 删除已经失效的记录 */
  cleanup(now: number = Date.now()): void {
    this.db
      .prepare(
        `DELETE FROM ip_block
         WHERE blocked_until <= ? AND first_fail_at <= ?`
      )
      .run(now, now - LOGIN_FAIL_WINDOW_MS);
  }

  /** 启动定期清理（启动时也会先清理一次） */
  startCleanup(intervalMs: number = IP_BLOCK_CLEANUP_INTERVAL_MS): void {
    if (this.cleanupTimer) return;

    this.cleanup();
    this.cleanupTimer = setInterval(() => {
      try {
        this.cleanup();
      } catch (error) {
        console.error("清理登录失败记录失败:", error);
      }
    }, intervalMs);

    // 不阻止进程退出（如果运行环境支持）
    (this.cleanupTimer as any).unref?.();
  }

  stopCleanup(): void {
    if (!this.cleanupTimer) return;
    clearInterval(this.cleanupTimer);
    this.cleanupTimer = null;
  }
}

/**
 * 获取客户端 IP。
 *
 * 直接连接时使用 socket 地址；如果请求来自本机或内网（通常是反向代理），
 * 则优先使用 X-Forwarded-For / X-Real-IP，避免所有用户共用代理 IP。
 */
export function getClientIp(
  server: RequestServer | null,
  request: Request,
  headers: Record<string, string | undefined>
): string {
  const directIp = normalizeIp(readDirectIp(server, request));
  const forwardedIp = readForwardedIp(headers);

  if (forwardedIp && (!directIp || isPrivateOrLoopback(directIp))) {
    return forwardedIp;
  }

  return directIp || forwardedIp;
}

function readDirectIp(
  server: RequestServer | null,
  request: Request
): string {
  try {
    return server?.requestIP(request)?.address ?? "";
  } catch (_) {
    return "";
  }
}

function readForwardedIp(
  headers: Record<string, string | undefined>
): string {
  const value =
    headers["x-forwarded-for"] ?? headers["x-real-ip"] ?? "";
  if (!value) return "";

  return normalizeIp(value.split(",")[0] ?? "");
}

function normalizeIp(ip: string): string {
  const value = ip.trim();
  // IPv4-mapped IPv6，例如 ::ffff:127.0.0.1
  return value.startsWith("::ffff:") ? value.slice(7) : value;
}

function isPrivateOrLoopback(ip: string): boolean {
  if (ip === "127.0.0.1" || ip === "::1") return true;

  if (ip.startsWith("10.") || ip.startsWith("192.168.")) return true;

  const match = /^172\.(\d{1,3})\./.exec(ip);
  if (match) {
    const second = Number(match[1]);
    if (second >= 16 && second <= 31) return true;
  }

  // IPv6 唯一本地地址（fc00::/7）和链路本地地址（fe80::/10）
  if (/^f[cd][0-9a-f]{2}:/i.test(ip) || /^fe80:/i.test(ip)) return true;

  return false;
}
