import { createClient } from "@supabase/supabase-js"
import { createAdminClient } from "@/lib/supabase/admin"
import type { PinDeps } from "@/lib/pin/service"

function fail(what: string, error: { message: string } | null): asserts error is null {
  if (error) throw new Error(`${what}: ${error.message}`)
}

/** Cài đặt thật của PinDeps: chỉ dùng service role, chỉ chạy ở server. */
export function createPinDeps(): PinDeps {
  const admin = createAdminClient()
  return {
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
    async takeAttempt(kind, email, ip) {
      const { data, error } = await admin.rpc("pin_take_attempt", { p_kind: kind, p_email: email, p_ip: ip })
      fail("take attempt", error)
      const row = (data as { allowed: boolean; retry_after_ms: number | string; attempt_id: string | null; hit_limit: boolean }[])[0]
      if (!row) throw new Error("take attempt: không có kết quả")
      return row.allowed && row.attempt_id
        ? { allowed: true, id: row.attempt_id, hitLimit: row.hit_limit }
        : { allowed: false, retryAfterMs: Number(row.retry_after_ms) }
    },
    async markSucceeded(attemptId) {
      const { error } = await admin.from("pin_attempts").update({ succeeded: true }).eq("id", attemptId)
      fail("mark succeeded", error)
    },
    async isStaff(userId) {
      const { count, error } = await admin.from("profiles").select("id", { count: "exact", head: true }).eq("id", userId)
      fail("is staff", error)
      return (count ?? 0) > 0
    },
    async revokeSessions(userId) {
      const { error } = await admin.rpc("revoke_user_sessions", { p_user_id: userId })
      fail("revoke sessions", error)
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
      // signIn mở một phiên thật; đóng ngay (scope local: chỉ phiên này, không đụng phiên khác của user).
      if (!error) await client.auth.signOut({ scope: "local" })
      return !error
    },
  }
}
