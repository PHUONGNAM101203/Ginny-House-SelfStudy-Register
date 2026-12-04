import { describe, it, expect } from "vitest"
import { changePinSchema, forgotResetSchema, pinSchema } from "@/lib/validations/pin"

describe("pin validation", () => {
  it("accepts exactly 6 digits only", () => {
    expect(pinSchema.safeParse("012345").success).toBe(true)
    for (const bad of ["12345", "1234567", "12345a", "12 345", "", "１２３４５６"]) {
      expect(pinSchema.safeParse(bad).success).toBe(false)
    }
  })
  it("normalises the email and enforces password length", () => {
    const ok = forgotResetSchema.parse({ email: "  A@X.vn ", pin: "123456", newPassword: "12345678" })
    expect(ok.email).toBe("a@x.vn")
    expect(forgotResetSchema.safeParse({ email: "a@x.vn", pin: "123456", newPassword: "1234567" }).success).toBe(false)
  })
  it("change-pin needs both entries to match", () => {
    expect(changePinSchema.safeParse({ currentPassword: "x", newPin: "123456", newPinConfirm: "123457" }).success).toBe(false)
    expect(changePinSchema.safeParse({ currentPassword: "x", newPin: "123456", newPinConfirm: "123456" }).success).toBe(true)
  })
})
