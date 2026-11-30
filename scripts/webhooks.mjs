import {createHmac, timingSafeEqual} from "node:crypto";

export function signWebhook(secret, timestamp, body) {
  return "sha256=" + createHmac("sha256", secret).update(String(timestamp) + "." + body).digest("hex");
}

export function verifyWebhook(secret, timestamp, body, signature, now = Date.now()) {
  if (!/^\d{10}$/.test(String(timestamp)) || !/^sha256=[a-f0-9]{64}$/.test(signature ?? "") ||
    Math.abs(Math.floor(now / 1000) - Number(timestamp)) > 300) return false;
  return timingSafeEqual(Buffer.from(signWebhook(secret, timestamp, body)), Buffer.from(signature));
}
