"use client"

import { useState } from "react"
import { toast } from "sonner"
import { deactivateSlotLockAction, endSlotLockAfterThisWeekAction } from "@/actions/slot-locks"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"

type Mode = "next-week" | "now"

/** "2026-09-19" → "19/09". */
function dm(date: string) {
  const [, month, day] = date.split("-")
  return `${day}/${month}`
}

/**
 * The "Gỡ khoá" buttons for one lock, with a confirmation step in front of
 * each. Shared by the khoá/mở lịch page and by the popup that opens when an
 * admin clicks a locked cell on the calendar, so both ask the same question in
 * the same words: removing a lock reopens the slot to bookings at once.
 */
export function UnlockSlotLockButtons({
  lockId,
  repeats,
  onDone,
}: {
  lockId: string
  /** Only a repeating lock has a "next week" to open up. */
  repeats: boolean
  onDone?: () => void
}) {
  const [pending, setPending] = useState<Mode | null>(null)
  const [busy, setBusy] = useState(false)
  const [reason, setReason] = useState("")

  async function confirm() {
    if (!pending) return
    setBusy(true)
    if (pending === "next-week") {
      const result = await endSlotLockAfterThisWeekAction(lockId, reason)
      setBusy(false)
      if (!result.ok) return toast.error(result.error)
      toast.success(`Tuần này vẫn khoá, từ tuần sau mở (hết hiệu lực ${dm(result.data.effectiveTo)})`)
    } else {
      const result = await deactivateSlotLockAction(lockId, reason)
      setBusy(false)
      if (!result.ok) return toast.error(result.error)
      toast.success(repeats ? "Đã gỡ khoá, áp dụng cho cả tuần này" : "Đã gỡ khoá")
    }
    setPending(null)
    setReason("")
    onDone?.()
  }

  if (pending) {
    return (
      <div className="flex flex-col gap-2 rounded-lg border border-gold/40 bg-gold/10 p-2">
        <p className="text-xs font-medium text-gold-foreground">
          {pending === "next-week"
            ? "Tuần này vẫn khoá, từ tuần sau học sinh đặt được lại. Gỡ khoá từ tuần sau?"
            : repeats
              ? "Gỡ khoá ngay: học sinh đặt được chỗ này liền, cả tuần này. Chắc chắn gỡ?"
              : "Gỡ khoá: học sinh đặt được chỗ này liền. Chắc chắn gỡ?"}
        </p>
        <Textarea
          aria-label="Lý do gỡ khoá"
          placeholder="Lý do gỡ khoá (bắt buộc, tối đa 300 ký tự)"
          maxLength={300}
          rows={2}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="destructive" disabled={busy || reason.trim() === ""} onClick={confirm}>
            {busy ? "Đang gỡ..." : "Xác nhận gỡ khoá"}
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setPending(null); setReason("") }}>
            Không gỡ nữa
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-wrap gap-2">
      {repeats && (
        <Button size="sm" variant="outline" onClick={() => setPending("next-week")}>
          Gỡ khoá từ tuần sau
        </Button>
      )}
      <Button size="sm" variant="ghost" onClick={() => setPending("now")}>
        {repeats ? "Gỡ khoá ngay (cả tuần này)" : "Gỡ khoá"}
      </Button>
    </div>
  )
}
