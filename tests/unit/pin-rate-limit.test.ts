import { describe, it, expect } from "vitest"
import { decideAttempt, lockMessage, WINDOW_MS, type AttemptRecord } from "@/lib/pin/rate-limit"

const NOW = 1_000_000_000
const rec = (email: string, ip: string, agoMs: number): AttemptRecord => ({ email, ip, at: NOW - agoMs })
const many = (n: number, email: (i: number) => string, ip: (i: number) => string) =>
  Array.from({ length: n }, (_, i) => rec(email(i), ip(i), 1000 * (i + 1)))

describe("decideAttempt — verify (PIN / mật khẩu hiện tại)", () => {
  it("allows below 5 failures for email+IP, and flags the 5th as hitting the limit", () => {
    const f = many(3, () => "a", () => "1")
    expect(decideAttempt("verify", f, "a", "1", NOW)).toEqual({ allowed: true, hitLimit: false })
    const f4 = many(4, () => "a", () => "1")
    expect(decideAttempt("verify", f4, "a", "1", NOW)).toEqual({ allowed: true, hitLimit: true })
  })
  it("locks at 5 failures within 15 minutes until 15 minutes after the latest", () => {
    const f = many(5, () => "a", () => "1")
    expect(decideAttempt("verify", f, "a", "1", NOW)).toEqual({ allowed: false, retryAfterMs: WINDOW_MS - 1000 })
  })
  it("ignores failures older than 15 minutes", () => {
    const f = many(5, () => "a", () => "1").map((r) => ({ ...r, at: NOW - WINDOW_MS - 1 }))
    expect(decideAttempt("verify", f, "a", "1", NOW).allowed).toBe(true)
  })
  it("rotating IPs cannot dodge the per-email ceiling (15)", () => {
    const f = many(15, () => "a", (i) => `ip${i}`)
    expect(decideAttempt("verify", f, "a", "new-ip", NOW).allowed).toBe(false)
  })
  it("one IP sweeping many emails is capped at 10", () => {
    const f = many(10, (i) => `e${i}`, () => "1")
    expect(decideAttempt("verify", f, "fresh@x", "1", NOW).allowed).toBe(false)
    expect(decideAttempt("verify", f, "fresh@x", "2", NOW).allowed).toBe(true)
  })
})

describe("decideAttempt — start (bước 1)", () => {
  it("5 per IP across emails, 5 per email across IPs", () => {
    const byIp = many(5, (i) => `e${i}`, () => "1")
    expect(decideAttempt("start", byIp, "x", "1", NOW).allowed).toBe(false)
    const byEmail = many(5, () => "a", (i) => `ip${i}`)
    expect(decideAttempt("start", byEmail, "a", "zz", NOW).allowed).toBe(false)
    expect(decideAttempt("start", byEmail, "b", "zz", NOW).allowed).toBe(true)
  })
})

describe("lockMessage", () => {
  it("rounds up to whole minutes, minimum 1", () => {
    expect(lockMessage(61000)).toContain("2 phút")
    expect(lockMessage(10)).toContain("1 phút")
  })
})
