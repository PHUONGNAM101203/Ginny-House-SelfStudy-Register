import type { PinDeps, SecurityEventKind } from "@/lib/pin/service"
import { WINDOW_MS } from "@/lib/pin/rate-limit"

export type FakeState = {
  clock: { t: number }
  users: Map<string, { id: string; email: string; password: string }>
  pins: Map<string, string>
  attempts: { email: string; ip: string; ok: boolean; at: number }[]
  starts: { email: string; ip: string; at: number }[]
  events: { kind: SecurityEventKind; userId?: string | null; email?: string | null; actorId?: string | null; ip?: string | null }[]
  raceInsert: boolean
}

export function makeFake(users: { id: string; email: string; password: string }[] = []) {
  const state: FakeState = {
    clock: { t: 1_700_000_000_000 },
    users: new Map(users.map((u) => [u.id, { ...u }])),
    pins: new Map(),
    attempts: [],
    starts: [],
    events: [],
    raceInsert: false,
  }
  const byEmail = (email: string) => [...state.users.values()].find((u) => u.email === email)
  const deps: PinDeps = {
    now: () => state.clock.t,
    pepper: "",
    findUserId: async (email) => byEmail(email)?.id ?? null,
    getEmail: async (id) => state.users.get(id)?.email ?? null,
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
    failTimes: async (email, ip) => {
      const f = state.attempts.filter((a) => a.email === email && !a.ok && state.clock.t - a.at < WINDOW_MS)
      return { email: f.map((a) => a.at), emailIp: f.filter((a) => a.ip === ip).map((a) => a.at) }
    },
    recordAttempt: async (email, ip, ok) => void state.attempts.push({ email, ip, ok, at: state.clock.t }),
    startTimes: async (email, ip) => {
      const f = state.starts.filter((s) => state.clock.t - s.at < WINDOW_MS)
      return { email: f.filter((s) => s.email === email).map((s) => s.at), ip: f.filter((s) => s.ip === ip).map((s) => s.at) }
    },
    recordStart: async (email, ip) => void state.starts.push({ email, ip, at: state.clock.t }),
    logEvent: async (e) => void state.events.push(e),
    updatePassword: async (id, password) => {
      const u = state.users.get(id)
      if (u) u.password = password
    },
    verifyPassword: async (email, password) => byEmail(email)?.password === password,
  }
  return { deps, state }
}
