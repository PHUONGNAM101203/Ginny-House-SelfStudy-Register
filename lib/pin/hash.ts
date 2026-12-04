import { randomBytes, scrypt, timingSafeEqual, createHmac, type ScryptOptions } from "node:crypto"

// PIN 6 số chỉ có 1.000.000 khả năng nên băm không cứu được nếu lộ DB;
// phần bảo vệ thật là giới hạn thử (rate-limit.ts + pin_take_attempt). Băm vẫn
// cần để không bao giờ lưu PIN thô. PIN_PEPPER (tuỳ chọn, chỉ ở server) buộc
// kẻ có DB phải có thêm cả khoá này mới dò ngoại tuyến được. Đặt trước khi có
// PIN đầu tiên và đừng đổi — đổi là mọi PIN cũ hết hiệu lực.
//
// scrypt BẤT ĐỒNG BỘ (chạy trên threadpool của libuv) để một đợt gọi không
// chặn event loop của cả app.
const KEY_LEN = 32
const SCRYPT = { N: 16384, r: 8, p: 1 } as const
const PREFIX = "scrypt"

function scryptAsync(secret: Buffer, salt: Buffer, keyLen: number, options: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(secret, salt, keyLen, options, (error, key) => (error ? reject(error) : resolve(key)))
  })
}

function prepare(pin: string, pepper: string): Buffer {
  return pepper ? createHmac("sha256", pepper).update(pin).digest() : Buffer.from(pin, "utf8")
}

export async function hashPin(pin: string, pepper = ""): Promise<string> {
  const salt = randomBytes(16)
  const key = await scryptAsync(prepare(pin, pepper), salt, KEY_LEN, SCRYPT)
  return [PREFIX, SCRYPT.N, salt.toString("base64"), key.toString("base64")].join("$")
}

export async function verifyPin(pin: string, stored: string, pepper = ""): Promise<boolean> {
  const [prefix, n, saltB64, keyB64] = stored.split("$")
  if (prefix !== PREFIX || !n || !saltB64 || !keyB64) return false
  const expected = Buffer.from(keyB64, "base64")
  const actual = await scryptAsync(prepare(pin, pepper), Buffer.from(saltB64, "base64"), expected.length, {
    ...SCRYPT,
    N: Number(n),
  })
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

// Băm giả để nhánh "không có gì để so" tốn thời gian như nhánh thật.
let dummyHash: Promise<string> | null = null
export async function burnVerifyTime(pin: string): Promise<void> {
  dummyHash ??= hashPin("000000")
  await verifyPin(pin, await dummyHash)
}
