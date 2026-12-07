import { describe, it, expect, vi, beforeEach } from "vitest"

// Gỡ khoá chỉ dành cho admin: quản sinh gọi thẳng action cũng phải bị chặn
// trước khi chạm tới bảng slot_locks (RLS slot_locks_admin_write là lớp thứ hai).

const update = vi.fn()
const eq = vi.fn()
let role: "admin" | "quan_sinh" = "quan_sinh"

class Redirected extends Error {}

vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Redirected(to)
  },
}))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), refresh: vi.fn() }))
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T,>(fn: T) => fn }))
vi.mock("@/lib/supabase/server", () => ({
  createServerClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
    from: (table: string) => {
      if (table === "profiles") {
        return { select: () => ({ eq: () => ({ single: async () => ({ data: { id: "u1", full_name: "T", role } }) }) }) }
      }
      return {
        update: (v: unknown) => {
          update(v)
          return { eq: (...a: unknown[]) => (eq(...a), Promise.resolve({ error: null })) }
        },
      }
    },
  }),
}))

import { deactivateSlotLockAction, endSlotLockAfterThisWeekAction } from "@/actions/slot-locks"

beforeEach(() => {
  update.mockClear()
  eq.mockClear()
})

describe("gỡ khoá lịch — phân quyền", () => {
  it("quản sinh không gỡ ngay được và không có thay đổi nào chạm DB", async () => {
    role = "quan_sinh"
    await expect(deactivateSlotLockAction("lock-1", "Thi thử xong")).rejects.toBeInstanceOf(Redirected)
    expect(update).not.toHaveBeenCalled()
  })

  it("quản sinh không gỡ từ tuần sau được", async () => {
    role = "quan_sinh"
    await expect(endSlotLockAfterThisWeekAction("lock-1", "Mở lại")).rejects.toBeInstanceOf(Redirected)
    expect(update).not.toHaveBeenCalled()
  })

  it("admin gỡ ngay: chỉ đặt active=false đúng khoá đó", async () => {
    role = "admin"
    await expect(deactivateSlotLockAction("lock-1", "Thi thử xong")).resolves.toEqual({ ok: true, data: null })
    expect(update).toHaveBeenCalledWith({
      active: false,
      deactivated_by: "u1",
      deactivated_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
      deactivate_reason: "Thi thử xong",
    })
    expect(eq).toHaveBeenCalledWith("id", "lock-1")
  })

  it("admin gỡ từ tuần sau: đặt effective_to là Chủ nhật, không tắt khoá", async () => {
    role = "admin"
    const res = await endSlotLockAfterThisWeekAction("lock-2", "  Mở cho tuần sau  ")
    expect(res.ok).toBe(true)
    const arg = update.mock.calls[0][0] as Record<string, unknown>
    expect(Object.keys(arg).sort()).toEqual(["deactivate_reason", "deactivated_at", "deactivated_by", "effective_to"])
    expect(arg.deactivated_by).toBe("u1")
    expect(arg.deactivate_reason).toBe("Mở cho tuần sau")
    expect(arg).not.toHaveProperty("active")
    expect(eq).toHaveBeenCalledWith("id", "lock-2")
  })

  it("lý do bắt buộc: trống hoặc quá 300 ký tự thì không ghi gì", async () => {
    role = "admin"
    for (const bad of ["", "   ", "x".repeat(301)]) {
      const a = await deactivateSlotLockAction("lock-3", bad)
      const b = await endSlotLockAfterThisWeekAction("lock-3", bad)
      expect(a.ok).toBe(false)
      expect(b.ok).toBe(false)
    }
    expect(update).not.toHaveBeenCalled()
  })

  it("quản sinh vẫn bị chặn dù có lý do hợp lệ", async () => {
    role = "quan_sinh"
    await expect(deactivateSlotLockAction("lock-1", "ok")).rejects.toBeInstanceOf(Redirected)
    expect(update).not.toHaveBeenCalled()
  })
})
