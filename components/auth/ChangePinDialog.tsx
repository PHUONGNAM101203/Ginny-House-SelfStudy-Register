"use client"

import { useState } from "react"
import { toast } from "sonner"
import { changePinAction } from "@/actions/pin"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DialogForm } from "@/components/ui/dialog-form"
import { PinField } from "@/components/auth/PinField"

/** Đã đăng nhập: tự đặt/đổi mã PIN quên mật khẩu, phải nhập lại mật khẩu hiện tại. */
export function ChangePinDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [currentPassword, setCurrentPassword] = useState("")
  const [newPin, setNewPin] = useState("")
  const [newPinConfirm, setNewPinConfirm] = useState("")
  const [submitting, setSubmitting] = useState(false)

  function handleOpenChange(next: boolean) {
    if (!next) {
      setCurrentPassword("")
      setNewPin("")
      setNewPinConfirm("")
    }
    onOpenChange(next)
  }

  async function submit() {
    setSubmitting(true)
    const result = await changePinAction({ currentPassword, newPin, newPinConfirm })
    setSubmitting(false)
    if (!result.ok) return toast.error(result.error)
    toast.success("Đã lưu mã PIN")
    handleOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Đổi mã PIN</DialogTitle>
          <DialogDescription>Mã PIN 6 số dùng khi quên mật khẩu. Nhập lại mật khẩu hiện tại để xác nhận.</DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="pin-current-password">Mật khẩu hiện tại</Label>
              <Input
                id="pin-current-password"
                type="password"
                autoComplete="current-password"
                className="h-11 rounded-lg"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                required
              />
            </div>
            <PinField id="pin-new" label="Mã PIN mới" value={newPin} onChange={setNewPin} />
            <PinField id="pin-new-confirm" label="Nhập lại mã PIN mới" value={newPinConfirm} onChange={setNewPinConfirm} />
          </div>
          <DialogFooter>
            <Button type="submit" disabled={submitting}>
              {submitting ? "Đang lưu..." : "Lưu mã PIN"}
            </Button>
          </DialogFooter>
        </DialogForm>
      </DialogContent>
    </Dialog>
  )
}
