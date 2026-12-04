import { createClient } from "@supabase/supabase-js"
import { createAdminClient } from "@/lib/supabase/admin"
import { WINDOW_MS } from "@/lib/pin/rate-limit"
import type { PinDeps } from "@/lib/pin/service"

const DAY_MS = 24 * 60 * 60 * 1000

function fail(what: string, error: { message: string } | null): asserts error is null {
  if (error) throw new Error(`${what}: ${error.message}`)
}

/** Cài đặt thật của PinDeps: chỉ dùng service role, chỉ chạy ở server. */
export function createPinDeps(): PinDeps {
  const admin = createAdminClient()
  return {
    now: () => Date.now(),
    pepper: process.env.PIN_PEPPER ?? "",

    async findUserId(email) {
      const { data, error } = await admin.rpc("find_auth_user_id_by_email", { p_email: email })
      fail("find user", error)
      return (data as string | null) ?? null
    },
    async getEmail(userId) {
      const { data, error } = await admin.auth.admin.getUserById(userId)
      if (error || !data.user) return null
      return data.user.email ?? null
    },
    async hasPin(userId) {
      const { count, error } = await admin
        .from("pin_credentials")
        .select("user_id", { count: "exact", head: true })
        .eq("user_id", userId)
      fail("has pin", error)
      return (count ?? 0) > 0
    },
    async getPinHash(userId) {
      const { data, error } = await admin.from("pin_credentials").select("pin_hash").eq("user_id", userId).maybeSingle()
      fail("get pin", error)
      return data?.pin_hash ?? null
    },
    async insertPinIfAbsent(userId, hash) {
      const { data, error } = await admin
        .from("pin_credentials")
        .upsert({ user_id: userId, pin_hash: hash }, { onConflict: "user_id", ignoreDuplicates: true })
        .select("user_id")
      fail("insert pin", error)
      return (data?.length ?? 0) > 0
    },
    async upsertPin(userId, hash) {
      const { error } = await admin
        .from("pin_credentials")
        .upsert({ user_id: userId, pin_hash: hash, updated_at: new Date().toISOString() }, { onConflict: "user_id" })
      fail("upsert pin", error)
    },
    async deletePin(userId) {
      const { error } = await admin.from("pin_credentials").delete().eq("user_id", userId)
      fail("delete pin", error)
    },
    async failTimes(email, ip) {
      const since = new Date(Date.now() - WINDOW_MS).toISOString()
      const { data, error } = await admin
        .from("pin_attempts")
        .select("ip, created_at")
        .eq("email", email)
        .eq("succeeded", false)
        .eq("kind", "verify")
        .gte("created_at", since)
      fail("fail times", error)
      const rows = data ?? []
      const ms = (r: { created_at: string }) => new Date(r.created_at).getTime()
      return { email: rows.map(ms), emailIp: rows.filter((r) => r.ip === ip).map(ms) }
    },
    async recordAttempt(email, ip, succeeded) {
      const { error } = await admin.from("pin_attempts").insert({ email, ip, succeeded })
      fail("record attempt", error)
      // Dọn dần, bảng không phình mãi.
      await admin.from("pin_attempts").delete().lt("created_at", new Date(Date.now() - DAY_MS).toISOString())
    },
    async startTimes(email, ip) {
      const since = new Date(Date.now() - WINDOW_MS).toISOString()
      const [byEmail, byIp] = await Promise.all([
        admin.from("pin_attempts").select("created_at").eq("kind", "start").eq("email", email).gte("created_at", since),
        admin.from("pin_attempts").select("created_at").eq("kind", "start").eq("ip", ip).gte("created_at", since),
      ])
      fail("start times", byEmail.error)
      fail("start times", byIp.error)
      const ms = (r: { created_at: string }) => new Date(r.created_at).getTime()
      return { email: (byEmail.data ?? []).map(ms), ip: (byIp.data ?? []).map(ms) }
    },
    async recordStart(email, ip) {
      const { error } = await admin.from("pin_attempts").insert({ email, ip, succeeded: false, kind: "start" })
      fail("record start", error)
    },
    async logEvent(e) {
      const { error } = await admin.from("auth_security_events").insert({
        kind: e.kind,
        user_id: e.userId ?? null,
        email: e.email ?? null,
        actor_id: e.actorId ?? null,
        ip: e.ip ?? null,
      })
      fail("log event", error)
    },
    async updatePassword(userId, password) {
      const { error } = await admin.auth.admin.updateUserById(userId, { password })
      fail("update password", error)
    },
    async verifyPassword(email, password) {
      // Client tách riêng, không lưu phiên, để không đụng cookie của người dùng.
      const client = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
        auth: { autoRefreshToken: false, persistSession: false },
      })
      const { error } = await client.auth.signInWithPassword({ email, password })
      return !error
    },
  }
}
