import { describeLockScope, lockDayLabel } from "@/lib/slot-locks"

export type LockLogEntry = {
  id: string
  branchName: string
  deskLabel: string | null
  dayOfWeek: number | null
  startTime: string
  endTime: string
  effectiveFrom: string | null
  effectiveTo: string | null
  /** Hết hạn từ tuần sau (còn hiệu lực tới hết tuần này) hay đã gỡ hẳn. */
  stillActive: boolean
  deactivatedAt: string
  deactivatedByName: string | null
  reason: string | null
}

const when = new Intl.DateTimeFormat("vi-VN", {
  timeZone: "Asia/Ho_Chi_Minh",
  dateStyle: "short",
  timeStyle: "short",
})

/** Nhật ký các lần gỡ khoá: ai gỡ, lúc nào, lý do. */
export function SlotLockLog({ entries }: { entries: LockLogEntry[] }) {
  if (entries.length === 0) return null
  return (
    <section className="flex flex-col gap-2" aria-label="Nhật ký gỡ khoá">
      <h2 className="text-base font-semibold">Nhật ký gỡ khoá</h2>
      <ul className="flex flex-col gap-2">
        {entries.map((e) => {
          const scope = { dayOfWeek: e.dayOfWeek, effectiveFrom: e.effectiveFrom, effectiveTo: e.effectiveTo }
          return (
            <li key={e.id} className="flex flex-col gap-0.5 rounded-lg border border-border p-3 text-sm">
              <p className="font-medium">
                {lockDayLabel(scope)} · {e.startTime.slice(0, 5)}–{e.endTime.slice(0, 5)} · {e.branchName} ·{" "}
                {e.deskLabel ?? "Cả cơ sở"}
              </p>
              <p className="text-xs text-muted-foreground">{describeLockScope(scope)}</p>
              <p className="text-xs">
                {e.stillActive ? "Hẹn gỡ từ tuần sau" : "Đã gỡ"} bởi{" "}
                <span className="font-medium">{e.deactivatedByName ?? "người đã bị xoá"}</span> lúc{" "}
                {when.format(new Date(e.deactivatedAt))}
              </p>
              <p className="text-xs text-muted-foreground">Lý do: {e.reason ?? "—"}</p>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
