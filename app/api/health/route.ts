import {sharedWorkspacesEnabled, teams} from "../../../lib/team-store";
import {json} from "../../../lib/team-http";
import {billingReady} from "../../../lib/stripe";

export const runtime = "nodejs";

export function GET() {
  try {
    if (sharedWorkspacesEnabled()) teams().sqlite.prepare("SELECT 1").get();
    return json({status: "ready", billingConfigured: billingReady()});
  } catch {
    return json({status:"unavailable"}, 503);
  }
}
