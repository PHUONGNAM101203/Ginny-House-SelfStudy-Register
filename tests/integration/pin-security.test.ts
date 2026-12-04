import { describe, it, expect, beforeAll, afterAll, vi } from "vitest"
import { createClient, type SupabaseClient } from "@supabase/supabase-js"
import { createPinDeps } from "@/lib/pin/deps"
import { adminResetPin, changePin, resetPasswordWithPin, startReset } from "@/lib/pin/service"

// Chạy trên Supabase LOCAL (supabase start). Không bao giờ trỏ vào VPS/cloud.
// Thiếu env hoặc URL không phải localhost thì CẢ NHÓM bị skip (không nạp client lúc import).
const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ""
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? ""
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY ?? ""
const runnable = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/.test(URL_) && !!ANON && !!SERVICE

vi.setConfig({ testTimeout: 60_000, hookTimeout: 30_000 })

const email = `pin-test-${Date.now()}@example.com`
const IP = "10.0.0.1"
let userId = ""
let managerId = ""
let n = 0
let anon: SupabaseClient
let admin: SupabaseClient

// IP khác nhau mỗi lần để không chạm giới hạn bước 1 ngoài ý muốn.
const newIp = () => `10.9.${Math.floor(++n / 250)}.${n % 250}`
const signIn = (e: string, password: string) => createClient(URL_, ANON, { auth: { persistSession: false } }).auth.signInWithPassword({ email: e, password })

describe.skipIf(!runnable)("forgot-password PIN (local Supabase)", () => {
  beforeAll(async () => {
    anon = createClient(URL_, ANON)
    admin = createClient(URL_, SERVICE, { auth: { persistSession: false } })
    const { data, error } = await admin.auth.admin.createUser({ email, password: "mat-khau-cu-1", email_confirm: true })
    expect(error).toBeNull()
    userId = data.user!.id
    await admin.from("profiles").insert({ id: userId, full_name: "Thử PIN", role: "quan_sinh" })
    const m = await admin.auth.admin.createUser({ email: `manager-${Date.now()}@example.com`, password: "mat-khau-qly-1", email_confirm: true })
    managerId = m.data.user!.id
    await admin.from("profiles").insert({ id: managerId, full_name: "Quản lý thử", role: "admin" })
  })
  afterAll(async () => {
    if (!admin) return
    await admin.from("pin_attempts").delete().like("email", "%@example.com")
    await admin.from("auth_security_events").delete().like("email", "%@example.com")
    if (userId) await admin.auth.admin.deleteUser(userId)
    if (managerId) await admin.auth.admin.deleteUser(managerId)
  })

  it("anon and authenticated cannot read or write the tables, nor call the new functions", async () => {
    for (const table of ["pin_credentials", "pin_attempts", "auth_security_events"]) {
      const read = await anon.from(table).select("*")
      expect(read.error !== null || (read.data ?? []).length === 0).toBe(true)
      const write = await anon.from(table).insert(table === "pin_credentials" ? { user_id: userId, pin_hash: "x" } : { email, ip: IP, kind: "pin_set" })
      expect(write.error).not.toBeNull()
    }
    const signed = createClient(URL_, ANON, { auth: { persistSession: false } })
    await signed.auth.signInWithPassword({ email, password: "mat-khau-cu-1" })
    const asUser = await signed.from("pin_credentials").select("*")
    expect(asUser.error !== null || (asUser.data ?? []).length === 0).toBe(true)
    expect((await signed.from("pin_credentials").insert({ user_id: userId, pin_hash: "x" })).error).not.toBeNull()
    for (const client of [anon, signed]) {
      expect((await client.rpc("find_auth_user_id_by_email", { p_email: email })).error).not.toBeNull()
      expect((await client.rpc("pin_take_attempt", { p_kind: "verify", p_email: email, p_ip: IP })).error).not.toBeNull()
      expect((await client.rpc("revoke_user_sessions", { p_user_id: userId })).error).not.toBeNull()
    }
    expect((await admin.rpc("find_auth_user_id_by_email", { p_email: email })).data).toBe(userId)
  })

  it("50 parallel wrong PINs compare at most 5 (atomic limit), and the correct PIN is locked out too", async () => {
    const deps = createPinDeps()
    const target = `race-${Date.now()}@example.com`
    const ip = newIp()
    const results = await Promise.all(
      Array.from({ length: 50 }, (_, i) =>
        resetPasswordWithPin(deps, { email: target, pin: String(i).padStart(6, "0"), newPassword: "mat-khau-moi-x" }, ip)
      )
    )
    const { data: rows } = await admin.from("pin_attempts").select("id").eq("email", target).eq("kind", "verify")
    expect(rows).toHaveLength(5)
    expect(results.filter((r) => !r.ok && r.error.includes("thử lại sau"))).toHaveLength(45)
    // cũng không lách được bằng nhiều IP: trần theo email là 15
    const many = await Promise.all(
      Array.from({ length: 50 }, (_, i) =>
        resetPasswordWithPin(deps, { email: target, pin: String(i).padStart(6, "0"), newPassword: "mat-khau-moi-x" }, newIp())
      )
    )
    const { data: rows2 } = await admin.from("pin_attempts").select("id").eq("email", target).eq("kind", "verify")
    expect(rows2).toHaveLength(15)
    expect(many.filter((r) => !r.ok && r.error.includes("thử lại sau")).length).toBeGreaterThanOrEqual(40)
  })

  it("step 1: 50 parallel calls let exactly 5 through per email; step 2 is capped per IP across emails", async () => {
    const deps = createPinDeps()
    const e1 = `start-${Date.now()}@example.com`
    const r = await Promise.all(Array.from({ length: 50 }, () => startReset(deps, e1, newIp())))
    expect(r.filter((x) => x.ok)).toHaveLength(5)

    const ip = newIp()
    const sweep = await Promise.all(
      Array.from({ length: 30 }, (_, i) =>
        resetPasswordWithPin(deps, { email: `sweep${i}-${Date.now()}@example.com`, pin: "123456", pinConfirm: "123456", newPassword: "mat-khau-moi-x" }, ip)
      )
    )
    expect(sweep.filter((x) => !x.ok && x.error.includes("thử lại sau"))).toHaveLength(20)
  })

  it("full flow: first-time PIN, forgot with PIN, change PIN, lockout, manager reset, sessions revoked", async () => {
    const deps = createPinDeps()
    const mode = async () => {
      const r = await startReset(deps, email, newIp())
      return r.ok ? r.data.mode : r.error
    }
    expect(await mode()).toBe("set_pin")

    // một phiên đang mở (của "kẻ chiếm tài khoản") trước khi đặt lại
    const stolen = createClient(URL_, ANON, { auth: { persistSession: false } })
    const s1 = await stolen.auth.signInWithPassword({ email, password: "mat-khau-cu-1" })
    expect(s1.error).toBeNull()
    const refresh = s1.data.session!.refresh_token

    const first = await resetPasswordWithPin(deps, { email, pin: "123456", pinConfirm: "123456", newPassword: "mat-khau-moi-2" }, IP)
    expect(first.ok).toBe(true)
    expect((await signIn(email, "mat-khau-moi-2")).error).toBeNull()
    expect((await signIn(email, "mat-khau-cu-1")).error).not.toBeNull()
    // phiên cũ không làm mới được nữa
    const stale = await createClient(URL_, ANON, { auth: { persistSession: false } }).auth.refreshSession({ refresh_token: refresh })
    expect(stale.error).not.toBeNull()

    expect(await mode()).toBe("enter_pin")
    const { data: row } = await admin.from("pin_credentials").select("pin_hash").eq("user_id", userId).single()
    expect(row!.pin_hash).not.toContain("123456")

    expect((await resetPasswordWithPin(deps, { email, pin: "123456", newPassword: "mat-khau-moi-3" }, IP)).ok).toBe(true)

    // đổi PIN bằng mật khẩu hiện tại
    expect((await changePin(deps, { userId, email, currentPassword: "mat-khau-moi-3", newPin: "654321" }, IP)).ok).toBe(true)

    for (let i = 0; i < 5; i++) await resetPasswordWithPin(deps, { email, pin: "000000", newPassword: "khong-quan-trong" }, IP)
    const locked = await resetPasswordWithPin(deps, { email, pin: "654321", newPassword: "mat-khau-moi-4" }, IP)
    expect(locked.ok).toBe(false)
    expect((await signIn(email, "mat-khau-moi-3")).error).toBeNull()

    // quản lý (người khác) xoá PIN; tự xoá của mình bị chặn
    expect((await adminResetPin(deps, userId, userId)).ok).toBe(false)
    expect((await adminResetPin(deps, managerId, userId)).ok).toBe(true)
    expect(await mode()).toBe("set_pin")

    const { data: events } = await admin.from("auth_security_events").select("kind").eq("email", email)
    const kinds = (events ?? []).map((e) => e.kind)
    for (const k of ["pin_set", "password_reset", "pin_changed", "locked_out", "pin_reset_by_admin"]) expect(kinds).toContain(k)
    expect(JSON.stringify(events)).not.toMatch(/123456|654321/)
  })
})
