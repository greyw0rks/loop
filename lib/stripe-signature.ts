import {createHmac, timingSafeEqual} from "node:crypto";

export function validStripeSignature(raw: string, header: string, secret: string, now = Math.floor(Date.now() / 1000)) {
  const entries = header.split(",").map((item) => item.trim()).map((item) => item.split("=", 2));
  const timestamps = entries.filter(([key]) => key === "t");
  if (timestamps.length !== 1 || !/^\d{10}$/.test(timestamps[0][1] ?? "")) return false;
  const timestamp = Number(timestamps[0][1]);
  if (Math.abs(now - timestamp) > 300) return false;

  const hmac = createHmac("sha256", secret).update(timestamp + "." + raw).digest();
  return entries.some(([key, value]) =>
    key === "v1" && /^[a-f0-9]{64}$/i.test(value ?? "") && timingSafeEqual(Buffer.from(value, "hex"), hmac));
}
