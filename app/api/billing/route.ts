import {authenticated, body, handleError, json, origin, textValue} from "../../../lib/team-http";
import {RequestError, teams} from "../../../lib/team-store";
import {billingReady, createCustomer, openPortal, startCheckout} from "../../../lib/stripe";

export const runtime = "nodejs";

export function GET() {
  return json({enabled: billingReady()});
}

export async function POST(request: Request) {
  try {
    const site = origin(request, true);
    const caller = authenticated(request);
    const input = await body(request);
    const id = textValue(input.teamId, 36, "Workspace");
    const store = teams();
    store.requireRole(id, caller, ["owner"]);
    if (!billingReady()) throw new RequestError(503, "Billing is unavailable on this deployment.");

    let billing = store.billing(id);
    if (input.action === "portal") {
      if (!billing) throw new RequestError(400, "Start a subscription before opening the billing portal.");
      return json({url: await openPortal(billing.customer, site)});
    }
    if (input.action !== "checkout") throw new RequestError(400, "Unknown billing action.");
    if (!billing) {
      store.bindCustomer(id, await createCustomer(id));
      billing = store.billing(id);
    }
    if (!billing) throw new RequestError(500, "Billing account could not be created.");
    return json({url: await startCheckout(id, billing.customer, site)});
  } catch (error) {return handleError(error);}
}
