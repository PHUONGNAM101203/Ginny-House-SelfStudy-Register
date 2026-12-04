import { z } from "zod"

export const pinSchema = z.string().regex(/^\d{6}$/, "Mã PIN gồm đúng 6 chữ số")
const passwordSchema = z.string().min(8, "Mật khẩu tối thiểu 8 ký tự").max(72, "Mật khẩu tối đa 72 ký tự")
const emailSchema = z.string().trim().toLowerCase().email("Email không hợp lệ").max(254)

export const forgotStartSchema = z.object({ email: emailSchema })

export const forgotResetSchema = z.object({
  email: emailSchema,
  pin: pinSchema,
  // Chỉ bắt buộc khi tài khoản chưa có PIN (đặt PIN lần đầu, nhập 2 lần).
  pinConfirm: pinSchema.optional(),
  newPassword: passwordSchema,
})

export const changePinSchema = z
  .object({
    currentPassword: z.string().min(1, "Nhập mật khẩu hiện tại"),
    newPin: pinSchema,
    newPinConfirm: pinSchema,
  })
  .refine((v) => v.newPin === v.newPinConfirm, { path: ["newPinConfirm"], message: "Hai lần nhập PIN không khớp" })

export const adminResetPasswordSchema = z.object({
  id: z.string().uuid("Tài khoản không hợp lệ"),
  newPassword: passwordSchema,
})

export const adminResetPinSchema = z.object({ id: z.string().uuid("Tài khoản không hợp lệ") })
