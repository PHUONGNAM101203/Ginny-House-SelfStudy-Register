import { describe, it, expect } from "vitest"
import { hashPin, verifyPin } from "@/lib/pin/hash"

describe("hashPin / verifyPin", () => {
  it("accepts the right PIN and rejects a wrong one", async () => {
    const h = await hashPin("123456")
    expect(await verifyPin("123456", h)).toBe(true)
    expect(await verifyPin("123457", h)).toBe(false)
  })
  it("never stores the PIN and salts every hash", async () => {
    const a = await hashPin("123456")
    const b = await hashPin("123456")
    expect(a).not.toContain("123456")
    expect(a).not.toBe(b)
  })
  it("with a pepper, the same PIN fails without it", async () => {
    const h = await hashPin("123456", "khoa-bi-mat")
    expect(await verifyPin("123456", h, "khoa-bi-mat")).toBe(true)
    expect(await verifyPin("123456", h, "")).toBe(false)
    expect(await verifyPin("123456", h, "khac")).toBe(false)
  })
  it("returns false (not throw) on a malformed stored value", async () => {
    expect(await verifyPin("123456", "")).toBe(false)
    expect(await verifyPin("123456", "bcrypt$x")).toBe(false)
  })
  it("does not block the event loop while hashing", async () => {
    let ticks = 0
    const timer = setInterval(() => ticks++, 1)
    await Promise.all(Array.from({ length: 4 }, () => hashPin("123456")))
    clearInterval(timer)
    expect(ticks).toBeGreaterThan(3)
  })
})
