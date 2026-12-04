import { describe, it, expect } from "vitest"
import {
  adminResetPassword,
  adminResetPin,
  changePin,
  startReset,
  GENERIC_RESET_ERROR,
  PIN_MISMATCH_ERROR,
  resetPasswordWithPin,
} from "@/lib/pin/service"
import { hashPin } from "@/lib/pin/hash"
import { makeFake } from "./helpers/fake-pin-deps"

const U = { id: "u1", email: "a@x.vn", password: "matkhau-cu" }
const IP = "1.2.3.4"

const mode = async (deps: Parameters<typeof startReset>[0], email: string, ip = IP) => {
  const r = await startReset(deps, email, ip)
  return r.ok ? r.data.mode : r
}
const getResetMode = (deps: Parameters<typeof startReset>[0], email: string) => mode(deps, email, `ip-${Math.random()}`)

describe("startReset (bước 1)", () => {
  it("asks for the PIN only when the account has one; unknown email looks like 'set_pin'", async () => {
    const { deps, state } = makeFake([U])
    expect(await getResetMode(deps, "a@x.vn")).toBe("set_pin")
    expect(await getResetMode(deps, "khong-co@x.vn")).toBe("set_pin")
    state.pins.set("u1", hashPin("111111"))
    expect(await getResetMode(deps, "a@x.vn")).toBe("enter_pin")
  })
  it("locks one IP after 5 calls even across different emails (anti-enumeration), generic message", async () => {
    const { deps, state } = makeFake([U])
    for (let i = 0; i < 5; i++) {
      state.clock.t += 1000
      expect((await startReset(deps, `e${i}@x.vn`, IP)).ok).toBe(true)
    }
    const r = await startReset(deps, "a@x.vn", IP)
    expect(r.ok).toBe(false)
    expect((r as { error: string }).error).toContain("thử lại sau")
    expect(state.events.filter((e) => e.kind === "locked_out")).toHaveLength(1)
    // IP khác vẫn dùng được
    expect((await startReset(deps, "a@x.vn", "9.9.9.9")).ok).toBe(true)
  })
  it("locks one email after 5 calls even when rotating IPs; unknown email is limited the same way", async () => {
    const { deps, state } = makeFake([U])
    for (const email of ["a@x.vn", "la@x.vn"]) {
      for (let i = 0; i < 5; i++) {
        state.clock.t += 1000
        expect((await startReset(deps, email, `10.0.0.${i}`)).ok).toBe(true)
      }
      const r = await startReset(deps, email, "10.0.1.1")
      expect(r.ok).toBe(false)
      state.clock.t += 16 * 60 * 1000
    }
  })
  it("unlocks 15 minutes after the last call, and blocked calls do not extend the lock", async () => {
    const { deps, state } = makeFake([U])
    for (let i = 0; i < 5; i++) {
      state.clock.t += 1000
      await startReset(deps, "a@x.vn", IP)
    }
    const lockedAt = state.clock.t
    state.clock.t += 5 * 60 * 1000
    expect((await startReset(deps, "a@x.vn", IP)).ok).toBe(false)
    state.clock.t = lockedAt + 15 * 60 * 1000 + 1
    expect((await startReset(deps, "a@x.vn", IP)).ok).toBe(true)
  })
})

describe("resetPasswordWithPin — account has a PIN", () => {
  it("right PIN sets the new password and logs password_reset (no PIN in the log)", async () => {
    const { deps, state } = makeFake([U])
    state.pins.set("u1", hashPin("111111"))
    const r = await resetPasswordWithPin(deps, { email: U.email, pin: "111111", newPassword: "mat-khau-moi" }, IP)
    expect(r.ok).toBe(true)
    expect(state.users.get("u1")!.password).toBe("mat-khau-moi")
    expect(state.events.map((e) => e.kind)).toEqual(["password_reset"])
    expect(JSON.stringify(state.events)).not.toContain("111111")
  })
  it("wrong PIN fails generically and leaves the password alone", async () => {
    const { deps, state } = makeFake([U])
    state.pins.set("u1", hashPin("111111"))
    const r = await resetPasswordWithPin(deps, { email: U.email, pin: "222222", newPassword: "mat-khau-moi" }, IP)
    expect(r).toEqual({ ok: false, error: GENERIC_RESET_ERROR })
    expect(state.users.get("u1")!.password).toBe("matkhau-cu")
  })
  it("an attacker-supplied pinConfirm does not let them overwrite an existing PIN", async () => {
    const { deps, state } = makeFake([U])
    const original = hashPin("111111")
    state.pins.set("u1", original)
    const r = await resetPasswordWithPin(
      deps,
      { email: U.email, pin: "999999", pinConfirm: "999999", newPassword: "hacked-pass" },
      IP
    )
    expect(r.ok).toBe(false)
    expect(state.pins.get("u1")).toBe(original)
    expect(state.users.get("u1")!.password).toBe("matkhau-cu")
  })
})

describe("resetPasswordWithPin — no PIN yet (Q242 B)", () => {
  it("correct email + PIN twice sets the PIN and the password", async () => {
    const { deps, state } = makeFake([U])
    const r = await resetPasswordWithPin(deps, { email: U.email, pin: "123456", pinConfirm: "123456", newPassword: "mat-khau-moi" }, IP)
    expect(r.ok).toBe(true)
    expect(state.pins.has("u1")).toBe(true)
    expect(state.pins.get("u1")).not.toContain("123456")
    expect(state.users.get("u1")!.password).toBe("mat-khau-moi")
    expect(state.events.map((e) => e.kind)).toEqual(["pin_set", "password_reset"])
  })
  it("mismatching confirmation is rejected before touching anything", async () => {
    const { deps, state } = makeFake([U])
    const r = await resetPasswordWithPin(deps, { email: U.email, pin: "123456", pinConfirm: "123457", newPassword: "mat-khau-moi" }, IP)
    expect(r).toEqual({ ok: false, error: PIN_MISMATCH_ERROR })
    expect(state.pins.size).toBe(0)
  })
  it("missing confirmation on a no-PIN account fails generically", async () => {
    const { deps, state } = makeFake([U])
    const r = await resetPasswordWithPin(deps, { email: U.email, pin: "123456", newPassword: "mat-khau-moi" }, IP)
    expect(r).toEqual({ ok: false, error: GENERIC_RESET_ERROR })
    expect(state.pins.size).toBe(0)
  })
  it("never overwrites a PIN set by a concurrent request", async () => {
    const { deps, state } = makeFake([U])
    state.raceInsert = true
    const r = await resetPasswordWithPin(deps, { email: U.email, pin: "123456", pinConfirm: "123456", newPassword: "mat-khau-moi" }, IP)
    expect(r.ok).toBe(false)
    expect(state.pins.get("u1")).toBe("someone-else")
    expect(state.users.get("u1")!.password).toBe("matkhau-cu")
  })
})

describe("resetPasswordWithPin — unknown email and lockout", () => {
  it("unknown email gets the same generic error as a wrong PIN", async () => {
    const { deps } = makeFake([U])
    const r = await resetPasswordWithPin(deps, { email: "la@x.vn", pin: "123456", pinConfirm: "123456", newPassword: "mat-khau-moi" }, IP)
    expect(r).toEqual({ ok: false, error: GENERIC_RESET_ERROR })
  })
  it("locks after 5 wrong PINs, rejects even the right PIN, logs locked_out once, then unlocks after 15 minutes", async () => {
    const { deps, state } = makeFake([U])
    state.pins.set("u1", hashPin("111111"))
    const bad = { email: U.email, pin: "000000", newPassword: "mat-khau-moi" }
    for (let i = 0; i < 5; i++) {
      state.clock.t += 1000
      expect((await resetPasswordWithPin(deps, bad, IP)).ok).toBe(false)
    }
    expect(state.events.filter((e) => e.kind === "locked_out")).toHaveLength(1)
    const locked = await resetPasswordWithPin(deps, { ...bad, pin: "111111" }, IP)
    expect(locked.ok).toBe(false)
    expect((locked as { error: string }).error).toContain("thử lại sau")
    expect(state.users.get("u1")!.password).toBe("matkhau-cu")
    expect(state.events.filter((e) => e.kind === "locked_out")).toHaveLength(1)

    state.clock.t += 15 * 60 * 1000 + 1
    expect((await resetPasswordWithPin(deps, { ...bad, pin: "111111" }, IP)).ok).toBe(true)
  })
  it("another IP is not locked by the first IP's failures", async () => {
    const { deps, state } = makeFake([U])
    state.pins.set("u1", hashPin("111111"))
    for (let i = 0; i < 5; i++) {
      state.clock.t += 1000
      await resetPasswordWithPin(deps, { email: U.email, pin: "000000", newPassword: "mat-khau-moi" }, IP)
    }
    const r = await resetPasswordWithPin(deps, { email: U.email, pin: "111111", newPassword: "mat-khau-moi" }, "9.9.9.9")
    expect(r.ok).toBe(true)
  })
})

describe("changePin (signed in)", () => {
  const input = { userId: "u1", email: U.email, currentPassword: "matkhau-cu", newPin: "654321" }
  it("needs the current password", async () => {
    const { deps, state } = makeFake([U])
    const r = await changePin(deps, { ...input, currentPassword: "sai" }, IP)
    expect(r).toEqual({ ok: false, error: "Mật khẩu hiện tại không đúng" })
    expect(state.pins.size).toBe(0)
  })
  it("sets the first PIN (pin_set), then changes it (pin_changed)", async () => {
    const { deps, state } = makeFake([U])
    expect((await changePin(deps, input, IP)).ok).toBe(true)
    const first = state.pins.get("u1")
    expect((await changePin(deps, { ...input, newPin: "111222" }, IP)).ok).toBe(true)
    expect(state.pins.get("u1")).not.toBe(first)
    expect(state.events.map((e) => e.kind)).toEqual(["pin_set", "pin_changed"])
  })
  it("is rate limited on wrong passwords", async () => {
    const { deps, state } = makeFake([U])
    for (let i = 0; i < 5; i++) await changePin(deps, { ...input, currentPassword: "sai" }, IP)
    const r = await changePin(deps, input, IP)
    expect(r.ok).toBe(false)
    expect(state.pins.size).toBe(0)
  })
})

describe("manager actions", () => {
  it("adminResetPin deletes the PIN so the next 'forgot' sets a new one, and logs the actor", async () => {
    const { deps, state } = makeFake([U])
    state.pins.set("u1", hashPin("111111"))
    expect((await adminResetPin(deps, "boss", "u1")).ok).toBe(true)
    expect(state.pins.has("u1")).toBe(false)
    expect(state.events).toEqual([{ kind: "pin_reset_by_admin", userId: "u1", email: U.email, actorId: "boss" }])
    expect(await getResetMode(deps, U.email)).toBe("set_pin")
  })
  it("adminResetPassword sets the password and logs the actor", async () => {
    const { deps, state } = makeFake([U])
    expect((await adminResetPassword(deps, "boss", "u1", "mat-khau-moi")).ok).toBe(true)
    expect(state.users.get("u1")!.password).toBe("mat-khau-moi")
    expect(state.events[0]).toMatchObject({ kind: "password_reset_by_admin", actorId: "boss" })
  })
  it("fails cleanly for an unknown account", async () => {
    const { deps } = makeFake([U])
    expect((await adminResetPin(deps, "boss", "nope")).ok).toBe(false)
    expect((await adminResetPassword(deps, "boss", "nope", "mat-khau-moi")).ok).toBe(false)
  })
})
