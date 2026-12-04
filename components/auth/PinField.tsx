"use client"

import { KeyRoundIcon } from "lucide-react"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

/** Ô nhập PIN 6 số dùng chung (quên mật khẩu, đổi PIN). Chỉ nhận chữ số. */
export function PinField({
  id,
  label,
  value,
  onChange,
  autoComplete = "off",
  autoFocus,
}: {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  autoComplete?: string
  autoFocus?: boolean
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="relative">
        <KeyRoundIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          id={id}
          type="password"
          inputMode="numeric"
          pattern="\d{6}"
          maxLength={6}
          autoComplete={autoComplete}
          autoFocus={autoFocus}
          placeholder="6 chữ số"
          className="h-11 rounded-lg pl-9 tracking-widest"
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
          required
        />
      </div>
    </div>
  )
}
