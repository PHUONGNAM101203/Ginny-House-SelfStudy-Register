import { describe, it, expect } from "vitest"
import { hashPin, verifyPin } from "@/lib/pin/hash"

describe("hashPin / verifyPin", () => {
  it("accepts the right PIN and rejects a wrong one", () => {
    const h = hashPin("123456")
    expect(verifyPin("123456", h)).toBe(true)
    expect(verifyPin("123457", h)).toBe(false)
  })
  it("never stores the PIN and salts every hash", () => {
    const a = hashPin("123456")
    const b = hashPin("123456")
    expect(a).not.toContain("123456")
    expect(a).not.toBe(b)
  })
  it("with a pepper, the same PIN fails without it", () => {
    const h = hashPin("123456", "khoa-bi-mat")
    expect(verifyPin("123456", h, "khoa-bi-mat")).toBe(true)
    expect(verifyPin("123456", h, "")).toBe(false)
    expect(verifyPin("123456", h, "khac")).toBe(false)
  })
  it("returns false (not throw) on a malformed stored value", () => {
    expect(verifyPin("123456", "")).toBe(false)
    expect(verifyPin("123456", "bcrypt$x")).toBe(false)
  })
})
