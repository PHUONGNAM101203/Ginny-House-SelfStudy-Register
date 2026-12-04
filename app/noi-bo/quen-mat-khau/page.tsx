"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { MailIcon, LockIcon, Loader2Icon, ArrowLeftIcon } from "lucide-react"
import { forgotPasswordResetAction, forgotPasswordStartAction } from "@/actions/pin"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { AuthShell } from "@/components/brand/AuthShell"
import { PinField } from "@/components/auth/PinField"

type Mode = "enter_pin" | "set_pin"

export default function ForgotPasswordPage() {
  const router = useRouter()
  const [email, setEmail] = useState("")
  const [mode, setMode] = useState<Mode | null>(null)
  const [pin, setPin] = useState("")
  const [pinConfirm, setPinConfirm] = useState("")
  const [newPassword, setNewPassword] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleEmail(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true)
    setError(null)
    const result = await forgotPasswordStartAction({ email })
    setLoading(false)
    if (!result.ok) return setError(result.error)
    setMode(result.data.mode)
  }

  async function handleReset(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true)
    setError(null)
    const result = await forgotPasswordResetAction({
      email,
      pin,
      pinConfirm: mode === "set_pin" ? pinConfirm : undefined,
      newPassword,
    })
    setLoading(false)
    if (!result.ok) return setError(result.error)
    toast.success("Đã đặt lại mật khẩu. Hãy đăng nhập bằng mật khẩu mới.")
    router.push("/noi-bo/dang-nhap")
  }

  const description =
    mode === null
      ? "Nhập email đăng nhập của bạn."
      : mode === "enter_pin"
        ? "Nhập mã PIN 6 số của bạn rồi đặt mật khẩu mới."
        : "Bạn chưa có mã PIN. Hãy đặt mã PIN 6 số (nhớ kỹ để dùng cho lần quên sau) rồi đặt mật khẩu mới."

  return (
    <AuthShell title="Quên mật khẩu" description={description}>
      {mode === null ? (
        <form onSubmit={handleEmail} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="email">Email</Label>
            <div className="relative">
              <MailIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="email"
                type="email"
                autoComplete="email"
                placeholder="ban@gmail.com"
                className="h-11 rounded-lg pl-9"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>
          </div>
          {error && <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
          <Button type="submit" disabled={loading} className="h-11 w-full gap-2 rounded-lg">
            {loading ? <Loader2Icon className="size-4 animate-spin motion-reduce:animate-none" /> : null}
            Tiếp tục
          </Button>
        </form>
      ) : (
        <form onSubmit={handleReset} className="space-y-4">
          <PinField id="pin" label={mode === "enter_pin" ? "Mã PIN" : "Mã PIN mới"} value={pin} onChange={setPin} autoFocus />
          {mode === "set_pin" && (
            <PinField id="pin-confirm" label="Nhập lại mã PIN" value={pinConfirm} onChange={setPinConfirm} />
          )}
          <div className="space-y-1.5">
            <Label htmlFor="new-password">Mật khẩu mới</Label>
            <div className="relative">
              <LockIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="new-password"
                type="password"
                autoComplete="new-password"
                placeholder="Tối thiểu 8 ký tự"
                className="h-11 rounded-lg pl-9"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
              />
            </div>
          </div>
          {error && <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
          <Button type="submit" disabled={loading} className="h-11 w-full gap-2 rounded-lg">
            {loading ? <Loader2Icon className="size-4 animate-spin motion-reduce:animate-none" /> : null}
            Đặt lại mật khẩu
          </Button>
          {mode === "enter_pin" && (
            <p className="text-center text-xs text-muted-foreground">Quên mã PIN? Nhờ quản lý đặt lại PIN cho bạn.</p>
          )}
        </form>
      )}
      <Link
        href="/noi-bo/dang-nhap"
        className="mt-4 flex items-center justify-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground"
      >
        <ArrowLeftIcon className="size-4" />
        Quay lại đăng nhập
      </Link>
    </AuthShell>
  )
}
