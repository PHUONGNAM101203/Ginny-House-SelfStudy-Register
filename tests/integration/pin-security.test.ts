import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { createClient } from "@supabase/supabase-js"
import { createPinDeps } from "@/lib/pin/deps"
import { changePin, startReset, resetPasswordWithPin, adminResetPin } from "@/lib/pin/service"

// Chạy trên Supabase LOCAL (supabase start). Không bao giờ trỏ vào VPS/cloud.
const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321"
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? ""
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY ?? ""
const isLocal = /127\.0\.0\.1|localhost/.test(URL_)

const anon = createClient(URL_, ANON)
const admin = createClient(URL_, SERVICE, { auth: { persistSession: false } })
const email = `pin-test-${Date.now()}@example.com`
const IP = "10.0.0.1"
let userId = ""
let n = 0
// IP khác nhau mỗi lần để không chạm giới hạn bước 1 ngoài ý muốn.
const getResetMode = async (deps: Parameters<typeof startReset>[0], e: string) => {
  const r = await startReset(deps, e, `10.9.0.${++n}`)
  return r.ok ? r.data.mode : r.error
}

describe.skipIf(!isLocal || !SERVICE)("forgot-password PIN (local Supabase)", () => {
  beforeAll(async () => {
    const { data, error } = await admin.auth.admin.createUser({ email, password: "mat-khau-cu-1", email_confirm: true })
    expect(error).toBeNull()
    userId = data.user!.id
  })
  afterAll(async () => {
    await admin.from("pin_attempts").delete().eq("email", email)
    await admin.from("auth_security_events").delete().eq("email", email)
    if (userId) await admin.auth.admin.deleteUser(userId)
  })

  it("anon and authenticated cannot read or write any of the three tables", async () => {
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
    const wUser = await signed.from("pin_credentials").insert({ user_id: userId, pin_hash: "x" })
    expect(wUser.error).not.toBeNull()
  })

  it("find_auth_user_id_by_email is not callable by anon/authenticated, but is by service_role", async () => {
    const a = await anon.rpc("find_auth_user_id_by_email", { p_email: email })
    expect(a.error).not.toBeNull()
    const s = await admin.rpc("find_auth_user_id_by_email", { p_email: email })
    expect(s.data).toBe(userId)
  })

  it("full flow: first-time PIN + new password, then forgot with PIN, lockout, admin reset", async () => {
    const deps = createPinDeps()
    expect(await getResetMode(deps, email)).toBe("set_pin")

    const first = await resetPasswordWithPin(deps, { email, pin: "123456", pinConfirm: "123456", newPassword: "mat-khau-moi-2" }, IP)
    expect(first.ok).toBe(true)
    const login = await createClient(URL_, ANON).auth.signInWithPassword({ email, password: "mat-khau-moi-2" })
    expect(login.error).toBeNull()
    const oldLogin = await createClient(URL_, ANON).auth.signInWithPassword({ email, password: "mat-khau-cu-1" })
    expect(oldLogin.error).not.toBeNull()
    expect(await getResetMode(deps, email)).toBe("enter_pin")

    // hash đã lưu, không phải PIN thô
    const { data: row } = await admin.from("pin_credentials").select("pin_hash").eq("user_id", userId).single()
    expect(row!.pin_hash).not.toContain("123456")

    const ok = await resetPasswordWithPin(deps, { email, pin: "123456", newPassword: "mat-khau-moi-3" }, IP)
    expect(ok.ok).toBe(true)

    // đăng nhập rồi đổi PIN bằng mật khẩu hiện tại
    expect((await changePin(deps, { userId, email, currentPassword: "mat-khau-moi-3", newPin: "654321" }, IP)).ok).toBe(true)

    // 5 lần sai → khoá, ngay cả PIN đúng cũng bị chặn
    for (let i = 0; i < 5; i++) await resetPasswordWithPin(deps, { email, pin: "000000", newPassword: "khong-quan-trong" }, IP)
    const locked = await resetPasswordWithPin(deps, { email, pin: "654321", newPassword: "mat-khau-moi-4" }, IP)
    expect(locked.ok).toBe(false)
    const stillOld = await createClient(URL_, ANON).auth.signInWithPassword({ email, password: "mat-khau-moi-3" })
    expect(stillOld.error).toBeNull()

    // quản lý xoá PIN → lần kế đặt PIN mới
    await adminResetPin(deps, userId, userId)
    expect(await getResetMode(deps, email)).toBe("set_pin")

    // bước 1 bị giới hạn thật trong DB: sau 5 lần theo email thì khoá
    const lim = `gioi-han-${Date.now()}@example.com`
    for (let i = 0; i < 5; i++) expect((await startReset(deps, lim, `10.8.0.${i}`)).ok).toBe(true)
    expect((await startReset(deps, lim, "10.8.0.99")).ok).toBe(false)
    await admin.from("pin_attempts").delete().eq("email", lim)

    const { data: events } = await admin.from("auth_security_events").select("kind").eq("email", email)
    const kinds = (events ?? []).map((e) => e.kind)
    for (const k of ["pin_set", "password_reset", "pin_changed", "locked_out", "pin_reset_by_admin"]) expect(kinds).toContain(k)
    expect(JSON.stringify(events)).not.toMatch(/123456|654321/)
  })
})
