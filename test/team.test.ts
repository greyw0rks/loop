import assert from "node:assert/strict";
import {createHmac} from "node:crypto";
import {test} from "node:test";
import {openTeams, RequestError} from "../lib/team-store.ts";
import {validStripeSignature} from "../lib/stripe-signature.ts";

test("wallet challenges cannot be replayed or exchanged across origins", () => {
  const store = openTeams(":memory:");
  try {
    const origin = "https://loop.example";
    const challenge = store.createChallenge("wallet-a", origin);
    assert.equal(store.challenge(challenge.nonce, "https://wrong.example"), undefined);
    assert.throws(() => store.acceptChallenge(challenge.nonce, origin, "wallet-b"), RequestError);
    const session = store.acceptChallenge(challenge.nonce, origin, "wallet-a");
    assert.equal(store.session(session), "wallet-a");
    assert.throws(() => store.acceptChallenge(challenge.nonce, origin, "wallet-a"), RequestError);
    store.endSession(session);
    assert.equal(store.session(session), undefined);
  } finally {store.sqlite.close();}
});

test("workspace roles protect membership, watchlists and subscription updates", () => {
  const store = openTeams(":memory:");
  try {
    const team = store.createTeam("owner", "Treasury");
    store.setMember(team, "owner", "viewer", "viewer");
    store.setMember(team, "owner", "editor", "editor");
    store.setWallet(team, "editor", "watch", "Operations");
    assert.equal(store.team(team, "viewer").wallets.length, 1);
    assert.throws(() => store.setWallet(team, "viewer", "watch", null), RequestError);
    assert.throws(() => store.setMember(team, "editor", "viewer", "editor"), RequestError);
    assert.throws(() => store.setMember(team, "owner", "owner", "remove"), RequestError);
    assert.throws(() => store.requireRole(team, "editor", ["owner"]), RequestError);
    store.bindCustomer(team, "cus_match");
    store.setBilling(team, "cus_wrong", "sub_wrong", "active");
    assert.equal(store.billing(team)?.status, null);
    store.setBilling(team, "cus_match", "sub_good", "active");
    assert.equal(store.billing(team)?.subscription, "sub_good");
    store.setMember(team, "owner", "viewer", "remove");
    assert.throws(() => store.team(team, "viewer"), RequestError);
  } finally {store.sqlite.close();}
});

test("Stripe webhook signatures cover exact bytes and expire after five minutes", () => {
  const now = 1796070000;
  const secret = "whsec_unit_fixture";
  const raw = '{"id":"evt_unit"}';
  const digest = createHmac("sha256", secret).update(now + "." + raw).digest("hex");
  const signature = "t=" + now + ",v1=invalid,v1=" + digest;
  assert.equal(validStripeSignature(raw, signature, secret, now), true);
  assert.equal(validStripeSignature(raw + " ", signature, secret, now), false);
  assert.equal(validStripeSignature(raw, signature, secret, now + 301), false);
  assert.equal(validStripeSignature(raw, signature + ",t=" + now, secret, now), false);
});
