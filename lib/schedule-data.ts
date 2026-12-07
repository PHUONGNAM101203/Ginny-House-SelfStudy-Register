import { createPublicClient } from "@/lib/supabase/public"
import { getMondayOfWeek, getWeekDates } from "@/lib/week"
import { sortDesks } from "@/lib/desks"
import { sortBranchesDefaultFirst } from "@/lib/branches"
import { parseYmd, vietnamToday } from "@/lib/vn-date"
import { addWeeks, format } from "date-fns"

export type Desk = { id: string; label: string }
export type RegistrationRow = {
  id: string
  deskId: string
  /** Null = a vacant recurring placeholder (migration 0034). */
  studentId: string | null
  date: string
  startTime: string
  endTime: string
  studentName: string | null
  /** Null for rows created before this field existed (migration 0005). */
  className: string | null
  /**
   * Non-null on every slot tied to a recurring schedule — including the very
   * first slot booked at the moment the "lịch cố định" checkbox is used
   * (create_registration sets this on the initial row too, not just the
   * later auto-materialized weeks — see migration 0002).
   */
  recurringRegistrationId: string | null
  /**
   * 'cancelled' rows are only ever fetched for the internal calendar (see
   * getScheduleData's includeCancelled). Gin Anh: quản sinh needs to see who
   * dropped out without anyone having to message them about it.
   */
  status: "active" | "cancelled"
}
/**
 * `dayOfWeek: null` = a one-off / date-range lock rather than a weekly one,
 * and the two date bounds are what stop it repeating (migration 0041). Decide
 * whether a lock covers a date with lib/slot-locks.ts's lockAppliesOn rather
 * than comparing these fields by hand.
 */
export type SlotLock = {
  /** Internal calendar only — the guest page never needs (or gets) a lock's id or reason. */
  id?: string
  reason?: string | null
  deskId: string | null
  dayOfWeek: number | null
  startTime: string
  endTime: string
  effectiveFrom: string | null
  effectiveTo: string | null
}

export async function getScheduleData(
  branchId: string,
  weekMonday: Date,
  /** The internal calendar also sees cancelled bookings; the guest page must not. */
  { internal = false }: { internal?: boolean } = {}
) {
  const supabase = createPublicClient()
  const dates = getWeekDates(weekMonday)
  const from = format(dates[0], "yyyy-MM-dd")
  const to = format(dates[6], "yyyy-MM-dd")

  const [{ data: desks }, { data: registrations }, { data: locks }] = await Promise.all([
    // No .order() here: Postgres would sort "Chỗ 10" before "Chỗ 2". The real
    // ordering is applied below with sortDesks (see lib/desks.ts).
    supabase.from("desks").select("id, label").eq("branch_id", branchId).eq("active", true),
    supabase
      .from("registrations")
      .select("id, desk_id, student_id, date, start_time, end_time, student_name, class_name, recurring_registration_id, status")
      .eq("branch_id", branchId)
      .in("status", internal ? ["active", "cancelled"] : ["active"])
      .gte("date", from)
      .lte("date", to)
      // .limit(10000) matches supabase/config.toml's raised `max_rows`: explicit and intentional
      // rather than silently truncating at PostgREST's default (which could render a booked slot
      // as free). TODO: replace with SQL-side aggregation (view/RPC) once data volume grows.
      .limit(10000),
    supabase
      .from("slot_locks")
      .select("id, desk_id, day_of_week, start_time, end_time, effective_from, effective_to, reason")
      .eq("branch_id", branchId)
      .eq("active", true),
  ])


  const rows = (registrations ?? []).map((r) => ({
    id: r.id,
    deskId: r.desk_id,
    studentId: r.student_id,
    date: r.date,
    startTime: toHm(r.start_time),
    endTime: toHm(r.end_time),
    studentName: r.student_name,
    className: r.class_name,
    recurringRegistrationId: r.recurring_registration_id,
    status: r.status,
  })) as RegistrationRow[]

  // A cancelled slot that someone else has since taken is no longer news —
  // showing both would stack two cards on one slot and make the grid lie
  // about who is sitting there. The live booking wins; the cancelled card
  // only survives while the slot is genuinely empty.
  const takenSlots = new Set(
    rows.filter((r) => r.status === "active").map((r) => `${r.deskId}|${r.date}|${r.startTime}`)
  )
  const visible = rows.filter(
    (r) => r.status === "active" || !takenSlots.has(`${r.deskId}|${r.date}|${r.startTime}`)
  )

  return {
    // Desk order is the grid's column order, so it has to be numeric.
    desks: sortDesks((desks ?? []) as Desk[]),
    registrations: visible,
    locks: (locks ?? []).map((l) => ({
      ...(internal ? { id: l.id, reason: l.reason } : {}),
      deskId: l.desk_id,
      dayOfWeek: l.day_of_week,
      startTime: toHm(l.start_time),
      endTime: toHm(l.end_time),
      effectiveFrom: l.effective_from,
      effectiveTo: l.effective_to,
    })) as SlotLock[],
  }
}

// Postgres `time` columns serialize over PostgREST as "HH:MM:SS" (or "HH:MM:SS.ffffff" if a value
// ever carries fractional seconds). The rest of the TS layer works with plain "HH:MM" strings
// (see lib/time-slots.ts), so normalize at this boundary before returning to callers.
function toHm(value: string): string {
  const [h, m] = value.split(":")
  return `${h}:${m}`
}

// How far ahead of the current week to auto-materialize recurring bookings.
// This is deliberately independent of MAX_YEARS_FROM_TODAY in
// lib/schedule-params.ts, which only bounds how far a visitor may *look*
// (navigate the `?day=` picker). Materializing is a *write* — the RPC below
// is security-definer and anon-callable — and the recurring-booking feature
// only needs to keep the near-term weeks filled in as time passes; there is
// no product reason to pre-insert real registration rows years in advance.
// Without its own bound, a visitor could walk `?day=` across every future
// week up to the 2-year display clamp and force-insert rows for all of them.
const MAX_MATERIALIZE_WEEKS_AHEAD = 8

export async function materializeWeek(weekMonday: Date) {
  // Guard against retroactively fabricating attendance. Both the guest page and
  // /noi-bo/lich call this for whatever week the URL asks for, so browsing back
  // to any past week used to insert source='recurring_auto' rows dated in the
  // past — sessions that never happened — which then poison the dashboard's
  // trend chart and frequency ranking. Materializing is only ever meaningful
  // for the current week onward.
  const currentMonday = getMondayOfWeek(parseYmd(vietnamToday()))
  const maxMonday = addWeeks(currentMonday, MAX_MATERIALIZE_WEEKS_AHEAD)
  const requested = format(weekMonday, "yyyy-MM-dd")
  const currentWeek = format(currentMonday, "yyyy-MM-dd")
  const maxWeek = format(maxMonday, "yyyy-MM-dd")
  if (requested < currentWeek || requested > maxWeek) return

  const supabase = createPublicClient()
  await supabase.rpc("materialize_recurring_registrations", {
    p_week_start: requested,
  })
}

export async function getBranches() {
  const supabase = createPublicClient()
  const { data } = await supabase.from("branches").select("id, code, name").order("name")
  return sortBranchesDefaultFirst(data ?? [])
}
