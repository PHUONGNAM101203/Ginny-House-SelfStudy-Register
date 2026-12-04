import { randomBytes, scryptSync, timingSafeEqual, createHmac } from "node:crypto"

// PIN 6 số chỉ có 1.000.000 khả năng nên băm không cứu được nếu lộ DB;
// phần bảo vệ thật là giới hạn thử (rate-limit.ts). Băm vẫn cần để không
// bao giờ lưu PIN thô. PIN_PEPPER (tuỳ chọn, chỉ ở server) buộc kẻ có DB
// phải có thêm cả khoá này mới dò ngoại tuyến được. Đặt trước khi có PIN
// đầu tiên và đừng đổi — đổi là mọi PIN cũ hết hiệu lực.
const KEY_LEN = 32
const SCRYPT = { N: 16384, r: 8, p: 1 } as const
const PREFIX = "scrypt"

function prepare(pin: string, pepper: string): Buffer {
  return pepper ? createHmac("sha256", pepper).update(pin).digest() : Buffer.from(pin, "utf8")
}

export function hashPin(pin: string, pepper = ""): string {
  const salt = randomBytes(16)
  const key = scryptSync(prepare(pin, pepper), salt, KEY_LEN, SCRYPT)
  return [PREFIX, SCRYPT.N, salt.toString("base64"), key.toString("base64")].join("$")
}

export function verifyPin(pin: string, stored: string, pepper = ""): boolean {
  const [prefix, n, saltB64, keyB64] = stored.split("$")
  if (prefix !== PREFIX || !n || !saltB64 || !keyB64) return false
  const expected = Buffer.from(keyB64, "base64")
  const actual = scryptSync(prepare(pin, pepper), Buffer.from(saltB64, "base64"), expected.length, {
    ...SCRYPT,
    N: Number(n),
  })
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

// Băm giả để lần thử với email không tồn tại tốn thời gian như thật.
const DUMMY_HASH = hashPin("000000")
export function burnVerifyTime(pin: string): void {
  verifyPin(pin, DUMMY_HASH)
}
