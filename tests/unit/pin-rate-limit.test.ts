import { describe, it, expect } from "vitest"
import { evaluateLock, lockMessage, WINDOW_MS } from "@/lib/pin/rate-limit"

const NOW = 1_000_000_000
const ago = (ms: number) => NOW - ms

describe("evaluateLock", () => {
  it("is open below 5 failures for email+IP", () => {
    const f = [ago(1000), ago(2000), ago(3000), ago(4000)]
    expect(evaluateLock(f, f, NOW).locked).toBe(false)
  })
  it("locks at 5 failures within 15 minutes, until 15 minutes after the latest", () => {
    const f = [ago(60000), ago(50000), ago(40000), ago(30000), ago(20000)]
    const r = evaluateLock(f, f, NOW)
    expect(r).toEqual({ locked: true, retryAfterMs: WINDOW_MS - 20000 })
  })
  it("ignores failures older than 15 minutes", () => {
    const f = [ago(WINDOW_MS + 1), ago(WINDOW_MS + 2), ago(WINDOW_MS + 3), ago(WINDOW_MS + 4), ago(1000)]
    expect(evaluateLock(f, f, NOW).locked).toBe(false)
  })
  it("unlocks once the lock period has passed", () => {
    const f = [ago(WINDOW_MS + 5), ago(WINDOW_MS + 4), ago(WINDOW_MS + 3), ago(WINDOW_MS + 2), ago(WINDOW_MS + 1)]
    expect(evaluateLock(f, f, NOW).locked).toBe(false)
  })
  it("failures from other IPs do not lock this IP", () => {
    const other = Array.from({ length: 6 }, (_, i) => ago(1000 * (i + 1)))
    expect(evaluateLock([], other, NOW).locked).toBe(false)
  })
  it("rotating IPs cannot dodge the per-email ceiling (15)", () => {
    const many = Array.from({ length: 15 }, (_, i) => ago(1000 * (i + 1)))
    expect(evaluateLock([], many, NOW).locked).toBe(true)
  })
})

describe("lockMessage", () => {
  it("rounds up to whole minutes, minimum 1", () => {
    expect(lockMessage(61000)).toContain("2 phút")
    expect(lockMessage(10)).toContain("1 phút")
  })
})
