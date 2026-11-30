import {handleError, json} from "../../../../lib/team-http";
import {teams} from "../../../../lib/team-store";
import {billingReady, currentSubscription, type Subscription} from "../../../../lib/stripe";
import {validStripeSignature} from "../../../../lib/stripe-signature";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const secret = process.env.LOOP_STRIPE_WEBHOOK_SECRET;
  if (!secret || !billingReady()) return json({error: "Billing unavailable."}, 503);
  const raw = await request.text();
  if (raw.length > 65536 || !validStripeSignature(raw, request.headers.get("stripe-signature") ?? "", secret)) {
    return json({error: "Invalid signature."}, 400);
  }
  let event: {type: string; data: {object: Subscription}};
  try {event = JSON.parse(raw);} catch {return json({error: "Invalid event."}, 400);}
  if (!["customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted"].includes(event?.type)) {
    return json({received: true});
  }

  try {
    const subscription = event.data?.object;
    const id = subscription?.metadata?.loop_team;
    if (id && typeof subscription.customer === "string") {
      const store = teams();
      const account = store.billing(id);
      if (account?.customer === subscription.customer) {
        const current = await currentSubscription(account.customer);
        store.setBilling(id, account.customer, current?.id ?? null, current?.status ?? "canceled");
      }
    }
    return json({received: true});
  } catch (error) {return handleError(error);}
}
