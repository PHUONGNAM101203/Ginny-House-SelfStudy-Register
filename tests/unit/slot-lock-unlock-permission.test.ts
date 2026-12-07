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
    await expect(deactivateSlotLockAction("lock-1")).rejects.toBeInstanceOf(Redirected)
    expect(update).not.toHaveBeenCalled()
  })

  it("quản sinh không gỡ từ tuần sau được", async () => {
    role = "quan_sinh"
    await expect(endSlotLockAfterThisWeekAction("lock-1")).rejects.toBeInstanceOf(Redirected)
    expect(update).not.toHaveBeenCalled()
  })

  it("admin gỡ ngay: chỉ đặt active=false đúng khoá đó", async () => {
    role = "admin"
    await expect(deactivateSlotLockAction("lock-1")).resolves.toEqual({ ok: true, data: null })
    expect(update).toHaveBeenCalledWith({ active: false })
    expect(eq).toHaveBeenCalledWith("id", "lock-1")
  })

  it("admin gỡ từ tuần sau: đặt effective_to là Chủ nhật, không tắt khoá", async () => {
    role = "admin"
    const res = await endSlotLockAfterThisWeekAction("lock-2")
    expect(res.ok).toBe(true)
    const arg = update.mock.calls[0][0] as Record<string, unknown>
    expect(Object.keys(arg)).toEqual(["effective_to"])
    expect(eq).toHaveBeenCalledWith("id", "lock-2")
  })
})
