// Giới hạn thử, bản thuần (không chạm DB). Bản chạy thật là hàm Postgres
// pin_take_attempt (migration 0043) — nguyên tử, chống gửi song song. Hằng số
// ở hai nơi phải khớp. Bản này dùng cho test và cho thông báo.
export const WINDOW_MS = 15 * 60 * 1000

export type AttemptKind = "start" | "verify"

type Limits = { emailIp: number; email: number; ip: number }

// start  = bước 1 (nhập email): 5/email, 5/IP, mọi lần gọi đều tính.
// verify = thử PIN / mật khẩu hiện tại: 5/email+IP, 15/email (đổi IP không né
//          được; 6 chữ số chỉ có 1.000.000 khả năng), 10/IP (chống quét nhiều email).
export const LIMITS: Record<AttemptKind, Limits> = {
  start: { emailIp: Infinity, email: 5, ip: 5 },
  verify: { emailIp: 5, email: 15, ip: 10 },
}

export type AttemptRecord = { email: string; ip: string; at: number }
export type AttemptDecision =
  | { allowed: false; retryAfterMs: number }
  | { allowed: true; hitLimit: boolean }

/** `failures`: các lượt chưa thành công cùng kind. Bị chặn thì khoá tới 15 phút sau lượt gần nhất của chiều bị chạm. */
export function decideAttempt(
  kind: AttemptKind,
  failures: AttemptRecord[],
  email: string,
  ip: string,
  now: number
): AttemptDecision {
  const limits = LIMITS[kind]
  const recent = failures.filter((f) => now - f.at < WINDOW_MS)
  const dims: [AttemptRecord[], number][] = [
    [recent.filter((f) => f.email === email && f.ip === ip), limits.emailIp],
    [recent.filter((f) => f.email === email), limits.email],
    [recent.filter((f) => f.ip === ip), limits.ip],
  ]
  let retryAfterMs = 0
  for (const [rows, max] of dims) {
    if (rows.length >= max) {
      retryAfterMs = Math.max(retryAfterMs, Math.max(...rows.map((r) => r.at)) + WINDOW_MS - now)
    }
  }
  if (retryAfterMs > 0) return { allowed: false, retryAfterMs }
  return { allowed: true, hitLimit: dims.some(([rows, max]) => rows.length + 1 === max) }
}

export function lockMessage(retryAfterMs: number): string {
  const minutes = Math.max(1, Math.ceil(retryAfterMs / 60000))
  return `Nhập sai quá nhiều lần. Vui lòng thử lại sau ${minutes} phút.`
}
