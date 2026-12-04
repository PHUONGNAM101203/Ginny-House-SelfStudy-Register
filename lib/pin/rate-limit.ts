// Giới hạn thử: 5 lần sai trong 15 phút theo email + IP thì khoá 15 phút kể
// từ lần sai gần nhất. Thêm một trần theo riêng email (mọi IP) để đổi IP
// không né được: 6 chữ số chỉ có 1.000.000 khả năng.
export const WINDOW_MS = 15 * 60 * 1000
export const MAX_FAILS_PER_EMAIL_IP = 5
export const MAX_FAILS_PER_EMAIL = 15

export type LockState = { locked: false } | { locked: true; retryAfterMs: number }

function lockFor(failTimes: number[], max: number, now: number): LockState {
  const recent = failTimes.filter((t) => now - t < WINDOW_MS)
  if (recent.length < max) return { locked: false }
  const retryAfterMs = Math.max(...recent) + WINDOW_MS - now
  return retryAfterMs > 0 ? { locked: true, retryAfterMs } : { locked: false }
}

/** Mốc thời gian (ms) các lần sai gần đây; trả về khoá nào đang áp dụng. */
export function evaluateLock(
  failsForEmailIp: number[],
  failsForEmail: number[],
  now: number
): LockState {
  const a = lockFor(failsForEmailIp, MAX_FAILS_PER_EMAIL_IP, now)
  const b = lockFor(failsForEmail, MAX_FAILS_PER_EMAIL, now)
  if (a.locked && b.locked) return { locked: true, retryAfterMs: Math.max(a.retryAfterMs, b.retryAfterMs) }
  return a.locked ? a : b
}

export function lockMessage(retryAfterMs: number): string {
  const minutes = Math.max(1, Math.ceil(retryAfterMs / 60000))
  return `Nhập sai quá nhiều lần. Vui lòng thử lại sau ${minutes} phút.`
}

export const MAX_STARTS_PER_EMAIL = 5
export const MAX_STARTS_PER_IP = 5

/**
 * Bước 1 (nhập email): mỗi lần gọi đều tính, đúng hay sai, vì chính việc dò email
 * là thứ cần chặn. 5 lần / 15 phút theo email (mọi IP) và 5 lần / 15 phút theo IP
 * (mọi email); khoá tới 15 phút sau lần gần nhất.
 */
export function evaluateStartLock(emailTimes: number[], ipTimes: number[], now: number): LockState {
  const a = lockFor(emailTimes, MAX_STARTS_PER_EMAIL, now)
  const b = lockFor(ipTimes, MAX_STARTS_PER_IP, now)
  if (a.locked && b.locked) return { locked: true, retryAfterMs: Math.max(a.retryAfterMs, b.retryAfterMs) }
  return a.locked ? a : b
}
