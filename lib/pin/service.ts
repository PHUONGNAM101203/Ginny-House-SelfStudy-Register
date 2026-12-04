import { burnVerifyTime, hashPin, verifyPin } from "@/lib/pin/hash"
import { lockMessage, type AttemptKind } from "@/lib/pin/rate-limit"
import type { ActionResult } from "@/types"

export type SecurityEventKind =
  | "pin_set"
  | "pin_changed"
  | "pin_reset_by_admin"
  | "password_reset"
  | "password_reset_by_admin"
  | "locked_out"

export type AttemptSlot =
  | { allowed: true; id: string; hitLimit: boolean }
  | { allowed: false; retryAfterMs: number }

// Mọi chỗ chạm DB/Auth đi qua đây để logic kiểm thử được mà không cần DB.
export type PinDeps = {
  pepper: string
  findUserId(email: string): Promise<string | null>
  getEmail(userId: string): Promise<string | null>
  /** Tài khoản có hàng trong profiles (nhân viên) hay không. */
  isStaff(userId: string): Promise<boolean>
  hasPin(userId: string): Promise<boolean>
  getPinHash(userId: string): Promise<string | null>
  /** Chỉ chèn khi chưa có PIN. Trả false nếu đã có (đua nhau đặt PIN lần đầu). */
  insertPinIfAbsent(userId: string, hash: string): Promise<boolean>
  upsertPin(userId: string, hash: string): Promise<void>
  deletePin(userId: string): Promise<void>
  /**
   * NGUYÊN TỬ: đếm + ghi một lượt thử trong cùng một giao dịch có khoá (hàm
   * Postgres pin_take_attempt). Phải gọi TRƯỚC khi so PIN / mật khẩu.
   */
  takeAttempt(kind: AttemptKind, email: string, ip: string): Promise<AttemptSlot>
  /** Lượt thử đúng thì không còn tính vào giới hạn. */
  markSucceeded(attemptId: string): Promise<void>
  logEvent(e: { kind: SecurityEventKind; userId?: string | null; email?: string | null; actorId?: string | null; ip?: string | null }): Promise<void>
  updatePassword(userId: string, password: string): Promise<void>
  /** Đăng xuất mọi phiên đang mở của user. */
  revokeSessions(userId: string): Promise<void>
  verifyPassword(email: string, password: string): Promise<boolean>
}

// Một câu cho mọi trường hợp sai (email lạ, PIN sai, tài khoản không có PIN
// mà thiếu bước xác nhận): người ngoài không phân biệt được email có tồn tại.
export const GENERIC_RESET_ERROR = "Không đặt lại được mật khẩu. Kiểm tra lại email và mã PIN."
export const PIN_MISMATCH_ERROR = "Hai lần nhập PIN không khớp"

export type ResetMode = "enter_pin" | "set_pin"

const NIL_UUID = "00000000-0000-0000-0000-000000000000"

/**
 * Bước 1: email lạ hay chưa có PIN đều hiện "đặt PIN", chỉ tài khoản đã có PIN mới hỏi PIN.
 * Mọi lần gọi đều tính vào giới hạn (5/15 phút theo email và theo IP), kể cả email không tồn tại.
 * Luôn chạy cùng số truy vấn dù email có tồn tại hay không.
 */
export async function startReset(deps: PinDeps, email: string, ip: string): Promise<ActionResult<{ mode: ResetMode }>> {
  const slot = await deps.takeAttempt("start", email, ip)
  if (!slot.allowed) return { ok: false, error: lockMessage(slot.retryAfterMs) }
  if (slot.hitLimit) await deps.logEvent({ kind: "locked_out", email, ip })
  const userId = await deps.findUserId(email)
  const hasPin = await deps.hasPin(userId ?? NIL_UUID)
  return { ok: true, data: { mode: userId && hasPin ? "enter_pin" : "set_pin" } }
}

async function afterPasswordChange(deps: PinDeps, userId: string) {
  // Đuổi phiên cũ (kẻ đã chiếm tài khoản không ở lại được bằng refresh token).
  // Mật khẩu đã đổi xong nên lỗi ở đây không làm hỏng thao tác, chỉ ghi lại.
  try {
    await deps.revokeSessions(userId)
  } catch (error) {
    console.error("revokeSessions failed", error)
  }
}

export type ResetInput = { email: string; pin: string; pinConfirm?: string; newPassword: string }

export async function resetPasswordWithPin(deps: PinDeps, input: ResetInput, ip: string): Promise<ActionResult<null>> {
  const { email, pin, pinConfirm, newPassword } = input

  // Không chạm DB và không tiết lộ tài khoản nào, nên đặt trước giới hạn.
  if (pinConfirm !== undefined && pinConfirm !== pin) return { ok: false, error: PIN_MISMATCH_ERROR }

  // Ghi lượt thử TRƯỚC khi so PIN: gửi song song thì chỉ vài lượt đầu được so.
  const slot = await deps.takeAttempt("verify", email, ip)
  if (!slot.allowed) return { ok: false, error: lockMessage(slot.retryAfterMs) }

  const fail = async (userId: string | null): Promise<ActionResult<null>> => {
    if (slot.hitLimit) await deps.logEvent({ kind: "locked_out", userId, email, ip })
    return { ok: false, error: GENERIC_RESET_ERROR }
  }

  const userId = await deps.findUserId(email)
  if (!userId) {
    await burnVerifyTime(pin)
    return fail(null)
  }

  const stored = await deps.getPinHash(userId)
  if (stored) {
    if (!(await verifyPin(pin, stored, deps.pepper))) return fail(userId)
    await deps.updatePassword(userId, newPassword)
    await afterPasswordChange(deps, userId)
    await deps.markSucceeded(slot.id)
    await deps.logEvent({ kind: "password_reset", userId, email, ip })
    return { ok: true, data: null }
  }

  // Chưa có PIN (Q242 B): đúng email là được đặt PIN lần đầu. Phải nhập 2 lần.
  if (pinConfirm === undefined) {
    await burnVerifyTime(pin)
    return fail(userId)
  }
  const inserted = await deps.insertPinIfAbsent(userId, await hashPin(pin, deps.pepper))
  if (!inserted) {
    // Có người vừa đặt PIN trước. Tuyệt đối không ghi đè.
    return fail(userId)
  }
  await deps.logEvent({ kind: "pin_set", userId, email, ip })
  await deps.updatePassword(userId, newPassword)
  await afterPasswordChange(deps, userId)
  await deps.markSucceeded(slot.id)
  await deps.logEvent({ kind: "password_reset", userId, email, ip })
  return { ok: true, data: null }
}

export type ChangePinInput = { userId: string; email: string; currentPassword: string; newPin: string }

/** Đã đăng nhập: đổi PIN phải nhập lại mật khẩu hiện tại. */
export async function changePin(deps: PinDeps, input: ChangePinInput, ip: string): Promise<ActionResult<null>> {
  const { userId, email, currentPassword, newPin } = input
  const slot = await deps.takeAttempt("verify", email, ip)
  if (!slot.allowed) return { ok: false, error: lockMessage(slot.retryAfterMs) }

  if (!(await deps.verifyPassword(email, currentPassword))) {
    if (slot.hitLimit) await deps.logEvent({ kind: "locked_out", userId, email, ip })
    return { ok: false, error: "Mật khẩu hiện tại không đúng" }
  }
  const had = await deps.hasPin(userId)
  await deps.upsertPin(userId, await hashPin(newPin, deps.pepper))
  await deps.markSucceeded(slot.id)
  await deps.logEvent({ kind: had ? "pin_changed" : "pin_set", userId, email, ip })
  return { ok: true, data: null }
}

const NOT_FOUND = "Không tìm thấy tài khoản"
const NOT_SELF = "Không thể tự đặt lại cho chính mình. Hãy dùng Đổi mã PIN hoặc nhờ quản lý khác."

// Chỉ nhân viên (có hàng trong profiles) và không phải chính người đang thao tác.
async function adminTarget(deps: PinDeps, actorId: string, targetId: string): Promise<{ email: string } | string> {
  if (actorId === targetId) return NOT_SELF
  if (!(await deps.isStaff(targetId))) return NOT_FOUND
  const email = await deps.getEmail(targetId)
  return email ? { email } : NOT_FOUND
}

/** Quản lý xoá PIN: lần quên kế tiếp người đó đặt PIN mới. */
export async function adminResetPin(deps: PinDeps, actorId: string, targetId: string): Promise<ActionResult<null>> {
  const target = await adminTarget(deps, actorId, targetId)
  if (typeof target === "string") return { ok: false, error: target }
  await deps.deletePin(targetId)
  await deps.logEvent({ kind: "pin_reset_by_admin", userId: targetId, email: target.email, actorId })
  return { ok: true, data: null }
}

export async function adminResetPassword(
  deps: PinDeps,
  actorId: string,
  targetId: string,
  newPassword: string
): Promise<ActionResult<null>> {
  const target = await adminTarget(deps, actorId, targetId)
  if (typeof target === "string") return { ok: false, error: target }
  await deps.updatePassword(targetId, newPassword)
  await afterPasswordChange(deps, targetId)
  await deps.logEvent({ kind: "password_reset_by_admin", userId: targetId, email: target.email, actorId })
  return { ok: true, data: null }
}
