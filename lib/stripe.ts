import {RequestError, sharedWorkspacesEnabled} from "./team-store";

type Customer = {id: string};
type Session = {id: string; url: string | null; status: string};
export type Subscription = {
  id: string;
  customer: string;
  status: string;
  metadata: {loop_team?: string};
  items: {data: {price: {id: string}}[]};
};

export function billingReady() {
  return sharedWorkspacesEnabled() && Boolean(process.env.LOOP_STRIPE_SECRET_KEY && process.env.LOOP_STRIPE_PRICE_ID && process.env.LOOP_STRIPE_WEBHOOK_SECRET);
}

async function stripe<T>(path: string, fields?: Record<string, string>, idempotency?: string): Promise<T> {
  if (!billingReady()) throw new RequestError(503, "Billing is unavailable on this deployment.");
  const headers = new Headers({Authorization: "Bearer " + process.env.LOOP_STRIPE_SECRET_KEY});
  if (idempotency) headers.set("Idempotency-Key", idempotency);
  const response = await fetch("https://api.stripe.com/v1/" + path, {
    method: fields ? "POST" : "GET", headers, body: fields ? new URLSearchParams(fields) : undefined,
    cache: "no-store", signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new RequestError(502, "Stripe could not complete the request. Try again.");
  return response.json();
}

export async function createCustomer(teamId: string) {
  return (await stripe<Customer>("customers", {"metadata[loop_team]": teamId}, "loop-customer-" + teamId)).id;
}

export async function currentSubscription(customer: string) {
  const subscriptions = await stripe<{data: Subscription[]}>("subscriptions?customer=" + encodeURIComponent(customer) + "&status=all&limit=100");
  return subscriptions.data.find((subscription) => subscription.items.data.some((item) => item.price.id === process.env.LOOP_STRIPE_PRICE_ID)
    && !["canceled", "incomplete_expired"].includes(subscription.status));
}

export async function startCheckout(teamId: string, customer: string, origin: string) {
  if (await currentSubscription(customer)) throw new RequestError(409, "Use Manage billing to update the existing subscription.");
  const sessions = await stripe<{data: Session[]}>("checkout/sessions?customer=" + encodeURIComponent(customer) + "&status=open&limit=1");
  if (sessions.data[0]?.url) return sessions.data[0].url;

  const session = await stripe<Session>("checkout/sessions", {
    mode: "subscription",
    customer,
    "line_items[0][price]": process.env.LOOP_STRIPE_PRICE_ID!,
    "line_items[0][quantity]": "1",
    "subscription_data[metadata][loop_team]": teamId,
    success_url: origin + "/#workspace",
    cancel_url: origin + "/#workspace",
  }, "loop-checkout-" + teamId + "-" + Math.floor(Date.now() / 900000));
  if (!session.url) throw new RequestError(502, "Stripe did not return a checkout link.");
  return session.url;
}

export async function openPortal(customer: string, origin: string) {
  const session = await stripe<Session>("billing_portal/sessions", {customer, return_url: origin + "/#workspace"});
  if (!session.url) throw new RequestError(502, "Stripe did not return a billing portal link.");
  return session.url;
}
