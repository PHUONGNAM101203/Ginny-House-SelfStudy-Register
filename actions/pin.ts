"use server"

import { headers } from "next/headers"
import { requireAdmin, requireProfile } from "@/lib/auth"
import { createPinDeps } from "@/lib/pin/deps"
import {
  adminResetPassword,
  adminResetPin,
  changePin,
  getResetMode,
  resetPasswordWithPin,
  type ResetMode,
} from "@/lib/pin/service"
import {
  adminResetPasswordSchema,
  adminResetPinSchema,
  changePinSchema,
  forgotResetSchema,
  forgotStartSchema,
} from "@/lib/validations/pin"
import type { ActionResult } from "@/types"

const UNEXPECTED = "Có lỗi xảy ra, vui lòng thử lại sau"

async function clientIp(): Promise<string> {
  const h = await headers()
  const forwarded = h.get("x-forwarded-for")?.split(",")[0]?.trim()
  return h.get("x-real-ip")?.trim() || forwarded || "unknown"
}

function firstIssue(error: { issues: { message: string }[] }) {
  return error.issues[0]?.message ?? "Dữ liệu không hợp lệ"
}

/** Quên mật khẩu, bước 1: cho biết cần nhập PIN hay đặt PIN. Không lộ email có tồn tại hay không. */
export async function forgotPasswordStartAction(input: unknown): Promise<ActionResult<{ mode: ResetMode }>> {
  const parsed = forgotStartSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
  try {
    return { ok: true, data: { mode: await getResetMode(createPinDeps(), parsed.data.email) } }
  } catch (error) {
    console.error("forgotPasswordStartAction failed", error)
    return { ok: false, error: UNEXPECTED }
  }
}

/** Quên mật khẩu, bước 2: PIN (hoặc đặt PIN lần đầu) rồi đặt mật khẩu mới. */
export async function forgotPasswordResetAction(input: unknown): Promise<ActionResult<null>> {
  const parsed = forgotResetSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
  try {
    return await resetPasswordWithPin(createPinDeps(), parsed.data, await clientIp())
  } catch (error) {
    console.error("forgotPasswordResetAction failed", error)
    return { ok: false, error: UNEXPECTED }
  }
}

/** Đã đăng nhập: tự đổi PIN, phải nhập lại mật khẩu hiện tại. */
export async function changePinAction(input: unknown): Promise<ActionResult<null>> {
  const profile = await requireProfile()
  const parsed = changePinSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
  try {
    const deps = createPinDeps()
    const email = await deps.getEmail(profile.id)
    if (!email) return { ok: false, error: UNEXPECTED }
    return await changePin(
      deps,
      { userId: profile.id, email: email.toLowerCase(), currentPassword: parsed.data.currentPassword, newPin: parsed.data.newPin },
      await clientIp()
    )
  } catch (error) {
    console.error("changePinAction failed", error)
    return { ok: false, error: UNEXPECTED }
  }
}

/** Quản lý xoá PIN của nhân viên: lần quên kế tiếp họ đặt PIN mới. */
export async function adminResetPinAction(input: unknown): Promise<ActionResult<null>> {
  const admin = await requireAdmin()
  const parsed = adminResetPinSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
  try {
    return await adminResetPin(createPinDeps(), admin.id, parsed.data.id)
  } catch (error) {
    console.error("adminResetPinAction failed", error)
    return { ok: false, error: UNEXPECTED }
  }
}

/** Quản lý đặt lại mật khẩu cho nhân viên. */
export async function adminResetPasswordAction(input: unknown): Promise<ActionResult<null>> {
  const admin = await requireAdmin()
  const parsed = adminResetPasswordSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
  try {
    return await adminResetPassword(createPinDeps(), admin.id, parsed.data.id, parsed.data.newPassword)
  } catch (error) {
    console.error("adminResetPasswordAction failed", error)
    return { ok: false, error: UNEXPECTED }
  }
}
