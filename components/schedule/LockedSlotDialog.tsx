"use client"

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { UnlockSlotLockButtons } from "@/components/admin/UnlockSlotLockButtons"
import { describeLockScope, lockDayLabel } from "@/lib/slot-locks"
import type { SlotLock } from "@/lib/schedule-data"

/**
 * What an admin sees on clicking a locked cell of the calendar: the lock(s)
 * holding it, in words, and the way to remove them. Before this the click did
 * nothing, so the only route was to know about the separate khoá/mở lịch page.
 */
export function LockedSlotDialog({
  open,
  onOpenChange,
  deskLabel,
  date,
  startTime,
  endTime,
  locks,
  onDone,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  deskLabel: string
  date: string
  startTime: string
  endTime: string
  locks: SlotLock[]
  onDone: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Khung giờ đang bị khoá</DialogTitle>
          <DialogDescription>
            {deskLabel} · {startTime}–{endTime} · {date.split("-").reverse().join("/")}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          {locks.map((l) => {
            const scope = { dayOfWeek: l.dayOfWeek, effectiveFrom: l.effectiveFrom, effectiveTo: l.effectiveTo }
            return (
              <div key={l.id ?? `${l.startTime}-${l.endTime}`} className="flex flex-col gap-2 rounded-lg border border-border p-3">
                <p className="text-sm font-medium">
                  {lockDayLabel(scope)} · {l.startTime}–{l.endTime}
                </p>
                <p className="text-xs font-medium text-muted-foreground">{describeLockScope(scope)}</p>
                <p className="text-xs text-muted-foreground">{l.deskId === null ? "Cả cơ sở" : deskLabel}</p>
                {l.reason && <p className="text-xs text-muted-foreground">Lý do: {l.reason}</p>}
                {l.id && <UnlockSlotLockButtons lockId={l.id} repeats={l.dayOfWeek !== null} onDone={onDone} />}
              </div>
            )
          })}
        </div>
      </DialogContent>
    </Dialog>
  )
}
