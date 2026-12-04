import { burnVerifyTime, hashPin, verifyPin } from "@/lib/pin/hash"
import { evaluateLock, evaluateStartLock, lockMessage, MAX_FAILS_PER_EMAIL_IP, WINDOW_MS } from "@/lib/pin/rate-limit"
import type { ActionResult } from "@/types"

export type SecurityEventKind =
  | "pin_set"
  | "pin_changed"
  | "pin_reset_by_admin"
  | "password_reset"
  | "password_reset_by_admin"
  | "locked_out"

// Mọi chỗ chạm DB/Auth đi qua đây để logic kiểm thử được mà không cần DB.
export type PinDeps = {
  now(): number
  pepper: string
  findUserId(email: string): Promise<string | null>
  getEmail(userId: string): Promise<string | null>
  hasPin(userId: string): Promise<boolean>
  getPinHash(userId: string): Promise<string | null>
  /** Chỉ chèn khi chưa có PIN. Trả false nếu đã có (đua nhau đặt PIN lần đầu). */
  insertPinIfAbsent(userId: string, hash: string): Promise<boolean>
  upsertPin(userId: string, hash: string): Promise<void>
  deletePin(userId: string): Promise<void>
  failTimes(email: string, ip: string): Promise<{ emailIp: number[]; email: number[] }>
  recordAttempt(email: string, ip: string, succeeded: boolean): Promise<void>
  /** Các lần gọi bước 1 gần đây: theo email (mọi IP) và theo IP (mọi email). */
  startTimes(email: string, ip: string): Promise<{ email: number[]; ip: number[] }>
  recordStart(email: string, ip: string): Promise<void>
  logEvent(e: { kind: SecurityEventKind; userId?: string | null; email?: string | null; actorId?: string | null; ip?: string | null }): Promise<void>
  updatePassword(userId: string, password: string): Promise<void>
  verifyPassword(email: string, password: string): Promise<boolean>
}

// Một câu cho mọi trường hợp sai (email lạ, PIN sai, tài khoản không có PIN
// mà thiếu bước xác nhận): người ngoài không phân biệt được email có tồn tại.
export const GENERIC_RESET_ERROR = "Không đặt lại được mật khẩu. Kiểm tra lại email và mã PIN."
export const PIN_MISMATCH_ERROR = "Hai lần nhập PIN không khớp"

export type ResetMode = "enter_pin" | "set_pin"

/**
 * Bước 1: email lạ hay chưa có PIN đều hiện "đặt PIN", chỉ tài khoản đã có PIN mới hỏi PIN.
 * Có giới hạn tốc độ (5 lần / 15 phút theo email và theo IP), tính cả email không tồn tại.
 */
export async function startReset(deps: PinDeps, email: string, ip: string): Promise<ActionResult<{ mode: ResetMode }>> {
  const times = await deps.startTimes(email, ip)
  const lock = evaluateStartLock(times.email, times.ip, deps.now())
  if (lock.locked) return { ok: false, error: lockMessage(lock.retryAfterMs) }
  await deps.recordStart(email, ip)
  // Ghi nhật ký đúng một lần, ở lần gọi làm chạm ngưỡng.
  const recent = (ts: number[]) => ts.filter((t) => deps.now() - t < WINDOW_MS).length + 1
  if (recent(times.email) === 5 || recent(times.ip) === 5) await deps.logEvent({ kind: "locked_out", email, ip })
  const userId = await deps.findUserId(email)
  const mode: ResetMode = userId && (await deps.hasPin(userId)) ? "enter_pin" : "set_pin"
  return { ok: true, data: { mode } }
}

async function lockStatus(deps: PinDeps, email: string, ip: string) {
  const times = await deps.failTimes(email, ip)
  return evaluateLock(times.emailIp, times.email, deps.now())
}

async function recordFailure(deps: PinDeps, email: string, ip: string, userId: string | null) {
  await deps.recordAttempt(email, ip, false)
  const times = await deps.failTimes(email, ip)
  // Ghi nhật ký đúng một lần, ở lần sai làm chạm ngưỡng.
  if (times.emailIp.filter((t) => deps.now() - t < 15 * 60 * 1000).length === MAX_FAILS_PER_EMAIL_IP) {
    await deps.logEvent({ kind: "locked_out", userId, email, ip })
  }
}

export type ResetInput = { email: string; pin: string; pinConfirm?: string; newPassword: string }

export async function resetPasswordWithPin(deps: PinDeps, input: ResetInput, ip: string): Promise<ActionResult<null>> {
  const { email, pin, pinConfirm, newPassword } = input

  const lock = await lockStatus(deps, email, ip)
  if (lock.locked) return { ok: false, error: lockMessage(lock.retryAfterMs) }

  // Kiểm tra trước mọi tra cứu để câu này không tiết lộ tài khoản nào.
  if (pinConfirm !== undefined && pinConfirm !== pin) return { ok: false, error: PIN_MISMATCH_ERROR }

  const userId = await deps.findUserId(email)
  const stored = userId ? await deps.getPinHash(userId) : null

  if (!userId) {
    burnVerifyTime(pin)
    await recordFailure(deps, email, ip, null)
    return { ok: false, error: GENERIC_RESET_ERROR }
  }

  if (stored) {
    if (!verifyPin(pin, stored, deps.pepper)) {
      await recordFailure(deps, email, ip, userId)
      return { ok: false, error: GENERIC_RESET_ERROR }
    }
    await deps.updatePassword(userId, newPassword)
    await deps.recordAttempt(email, ip, true)
    await deps.logEvent({ kind: "password_reset", userId, email, ip })
    return { ok: true, data: null }
  }

  // Chưa có PIN (Q242 B): đúng email là được đặt PIN lần đầu. Phải nhập 2 lần.
  if (pinConfirm === undefined) {
    await recordFailure(deps, email, ip, userId)
    return { ok: false, error: GENERIC_RESET_ERROR }
  }
  const inserted = await deps.insertPinIfAbsent(userId, hashPin(pin, deps.pepper))
  if (!inserted) {
    // Có người vừa đặt PIN trước. Tuyệt đối không ghi đè.
    await recordFailure(deps, email, ip, userId)
    return { ok: false, error: GENERIC_RESET_ERROR }
  }
  await deps.logEvent({ kind: "pin_set", userId, email, ip })
  await deps.updatePassword(userId, newPassword)
  await deps.recordAttempt(email, ip, true)
  await deps.logEvent({ kind: "password_reset", userId, email, ip })
  return { ok: true, data: null }
}

export type ChangePinInput = { userId: string; email: string; currentPassword: string; newPin: string }

/** Đã đăng nhập: đổi PIN phải nhập lại mật khẩu hiện tại. */
export async function changePin(deps: PinDeps, input: ChangePinInput, ip: string): Promise<ActionResult<null>> {
  const { userId, email, currentPassword, newPin } = input
  const lock = await lockStatus(deps, email, ip)
  if (lock.locked) return { ok: false, error: lockMessage(lock.retryAfterMs) }

  if (!(await deps.verifyPassword(email, currentPassword))) {
    await recordFailure(deps, email, ip, userId)
    return { ok: false, error: "Mật khẩu hiện tại không đúng" }
  }
  const had = await deps.hasPin(userId)
  await deps.upsertPin(userId, hashPin(newPin, deps.pepper))
  await deps.recordAttempt(email, ip, true)
  await deps.logEvent({ kind: had ? "pin_changed" : "pin_set", userId, email, ip })
  return { ok: true, data: null }
}

/** Quản lý xoá PIN: lần quên kế tiếp người đó đặt PIN mới. */
export async function adminResetPin(deps: PinDeps, actorId: string, targetId: string): Promise<ActionResult<null>> {
  const email = await deps.getEmail(targetId)
  if (!email) return { ok: false, error: "Không tìm thấy tài khoản" }
  await deps.deletePin(targetId)
  await deps.logEvent({ kind: "pin_reset_by_admin", userId: targetId, email, actorId })
  return { ok: true, data: null }
}

export async function adminResetPassword(
  deps: PinDeps,
  actorId: string,
  targetId: string,
  newPassword: string
): Promise<ActionResult<null>> {
  const email = await deps.getEmail(targetId)
  if (!email) return { ok: false, error: "Không tìm thấy tài khoản" }
  await deps.updatePassword(targetId, newPassword)
  await deps.logEvent({ kind: "password_reset_by_admin", userId: targetId, email, actorId })
  return { ok: true, data: null }
}
