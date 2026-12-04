"use client"

import { useState } from "react"
import { toast } from "sonner"
import { KeyRoundIcon, LockKeyholeIcon } from "lucide-react"
import { adminResetPasswordAction, adminResetPinAction } from "@/actions/pin"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DialogForm } from "@/components/ui/dialog-form"

type Staff = { id: string; full_name: string }

function ResetPinButton({ staff }: { staff: Staff }) {
  const [open, setOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  async function confirm() {
    setSubmitting(true)
    const result = await adminResetPinAction({ id: staff.id })
    setSubmitting(false)
    if (!result.ok) return toast.error(result.error)
    toast.success("Đã đặt lại mã PIN")
    setOpen(false)
  }

  return (
    <>
      <Button variant="ghost" size="icon-sm" aria-label="Đặt lại mã PIN" title="Đặt lại mã PIN" onClick={() => setOpen(true)}>
        <KeyRoundIcon className="size-4" />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Đặt lại mã PIN của {staff.full_name}?</DialogTitle>
            <DialogDescription>
              Mã PIN hiện tại sẽ bị xoá. Lần quên mật khẩu kế tiếp, {staff.full_name} sẽ đặt mã PIN mới.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={submitting}>
              Huỷ
            </Button>
            <Button onClick={confirm} disabled={submitting}>
              {submitting ? "Đang xử lý..." : "Đặt lại mã PIN"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

function ResetPasswordButton({ staff }: { staff: Staff }) {
  const [open, setOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [newPassword, setNewPassword] = useState("")

  function handleOpenChange(next: boolean) {
    if (!next) setNewPassword("")
    setOpen(next)
  }

  async function submit() {
    setSubmitting(true)
    const result = await adminResetPasswordAction({ id: staff.id, newPassword })
    setSubmitting(false)
    if (!result.ok) return toast.error(result.error)
    toast.success("Đã đặt lại mật khẩu")
    handleOpenChange(false)
  }

  return (
    <>
      <Button variant="ghost" size="icon-sm" aria-label="Đặt lại mật khẩu" title="Đặt lại mật khẩu" onClick={() => setOpen(true)}>
        <LockKeyholeIcon className="size-4" />
      </Button>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Đặt lại mật khẩu của {staff.full_name}</DialogTitle>
            <DialogDescription>Nhập mật khẩu mới rồi gửi lại cho nhân viên qua kênh riêng.</DialogDescription>
          </DialogHeader>
          <DialogForm onSubmit={submit}>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`reset-password-${staff.id}`}>Mật khẩu mới</Label>
              <Input
                id={`reset-password-${staff.id}`}
                type="password"
                autoComplete="new-password"
                placeholder="Tối thiểu 8 ký tự"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
              />
            </div>
            <DialogFooter>
              <Button type="submit" disabled={submitting}>
                {submitting ? "Đang lưu..." : "Đặt lại mật khẩu"}
              </Button>
            </DialogFooter>
          </DialogForm>
        </DialogContent>
      </Dialog>
    </>
  )
}

/** Hai nút quản lý đặt lại PIN / mật khẩu cho một nhân viên. */
export function StaffSecurityActions({ staff }: { staff: Staff }) {
  return (
    <>
      <ResetPinButton staff={staff} />
      <ResetPasswordButton staff={staff} />
    </>
  )
}
