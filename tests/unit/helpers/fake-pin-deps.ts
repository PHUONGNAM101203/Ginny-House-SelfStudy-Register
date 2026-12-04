import type { PinDeps, SecurityEventKind } from "@/lib/pin/service"
import { decideAttempt, type AttemptKind } from "@/lib/pin/rate-limit"

type Attempt = { id: string; kind: AttemptKind; email: string; ip: string; ok: boolean; at: number }

export type FakeState = {
  clock: { t: number }
  users: Map<string, { id: string; email: string; password: string }>
  staff: Set<string>
  pins: Map<string, string>
  attempts: Attempt[]
  events: { kind: SecurityEventKind; userId?: string | null; email?: string | null; actorId?: string | null; ip?: string | null }[]
  revoked: string[]
  raceInsert: boolean
  revokeFails: boolean
}

export function makeFake(users: { id: string; email: string; password: string }[] = []) {
  const state: FakeState = {
    clock: { t: 1_700_000_000_000 },
    users: new Map(users.map((u) => [u.id, { ...u }])),
    staff: new Set(users.map((u) => u.id)),
    pins: new Map(),
    attempts: [],
    events: [],
    revoked: [],
    raceInsert: false,
    revokeFails: false,
  }
  let seq = 0
  const byEmail = (email: string) => [...state.users.values()].find((u) => u.email === email)
  const deps: PinDeps = {
    pepper: "",
    findUserId: async (email) => byEmail(email)?.id ?? null,
    getEmail: async (id) => state.users.get(id)?.email ?? null,
    isStaff: async (id) => state.staff.has(id),
    hasPin: async (id) => state.pins.has(id),
    getPinHash: async (id) => state.pins.get(id) ?? null,
    insertPinIfAbsent: async (id, hash) => {
      if (state.raceInsert) state.pins.set(id, "someone-else")
      if (state.pins.has(id)) return false
      state.pins.set(id, hash)
      return true
    },
    upsertPin: async (id, hash) => void state.pins.set(id, hash),
    deletePin: async (id) => void state.pins.delete(id),
    // Đồng bộ giữa đọc và ghi, giống hàm Postgres có khoá: không có chỗ xen vào.
    takeAttempt: async (kind, email, ip) => {
      const failures = state.attempts.filter((a) => a.kind === kind && !a.ok)
      const d = decideAttempt(kind, failures, email, ip, state.clock.t)
      if (!d.allowed) return d
      const id = `a${++seq}`
      state.attempts.push({ id, kind, email, ip, ok: false, at: state.clock.t })
      return { allowed: true, id, hitLimit: d.hitLimit }
    },
    markSucceeded: async (id) => {
      const a = state.attempts.find((x) => x.id === id)
      if (a) a.ok = true
    },
    logEvent: async (e) => void state.events.push(e),
    updatePassword: async (id, password) => {
      const u = state.users.get(id)
      if (u) u.password = password
    },
    revokeSessions: async (id) => {
      if (state.revokeFails) throw new Error("boom")
      state.revoked.push(id)
    },
    verifyPassword: async (email, password) => byEmail(email)?.password === password,
  }
  return { deps, state }
}
