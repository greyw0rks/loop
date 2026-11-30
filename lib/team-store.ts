import {createHash, randomBytes, randomUUID} from "node:crypto";
import {mkdirSync} from "node:fs";
import {dirname, join} from "node:path";
import {DatabaseSync} from "node:sqlite";

export type TeamRole = "owner" | "editor" | "viewer";
export class RequestError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const schema = [
  "CREATE TABLE IF NOT EXISTS challenges (nonce TEXT PRIMARY KEY, address TEXT NOT NULL, origin TEXT NOT NULL, message TEXT NOT NULL, expires INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, address TEXT NOT NULL, expires INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS teams (id TEXT PRIMARY KEY, name TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS members (teamId TEXT REFERENCES teams(id), address TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('owner','editor','viewer')), PRIMARY KEY(teamId,address))",
  "CREATE TABLE IF NOT EXISTS wallets (teamId TEXT REFERENCES teams(id), address TEXT NOT NULL, label TEXT NOT NULL, PRIMARY KEY(teamId,address))",
  "CREATE TABLE IF NOT EXISTS billing (teamId TEXT PRIMARY KEY REFERENCES teams(id), customer TEXT NOT NULL UNIQUE, subscription TEXT, status TEXT)",
].join(";");

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const seconds = () => Math.floor(Date.now() / 1000);

export function openTeams(filename = process.env.LOOP_TEAMS_DB || join(process.cwd(), ".data", "teams.sqlite")) {
  if (filename !== ":memory:") mkdirSync(dirname(filename), {recursive: true, mode: 0o700});
  const sqlite = new DatabaseSync(filename);
  sqlite.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000;");
  if (filename !== ":memory:") sqlite.exec("PRAGMA journal_mode=WAL;");
  sqlite.exec(schema);

  const role = (teamId: string, address: string): TeamRole | undefined =>
    (sqlite.prepare("SELECT role FROM members WHERE teamId=? AND address=?").get(teamId, address) as {role: TeamRole} | undefined)?.role;

  function requireRole(teamId: string, address: string, allowed: TeamRole[]) {
    const actual = role(teamId, address);
    if (!actual || !allowed.includes(actual)) throw new RequestError(403, "Your wallet does not have access to this action.");
  }

  return {
    sqlite,
    role,
    requireRole,
    createChallenge(address: string, origin: string) {
      const now = seconds();
      sqlite.prepare("DELETE FROM challenges WHERE expires<=?").run(now);
      sqlite.prepare("DELETE FROM sessions WHERE expires<=?").run(now);
      const nonce = randomBytes(24).toString("hex");
      const expires = now + 300;
      const message = ["Sign in to Loop workspaces", "Origin: " + origin, "Wallet: " + address,
        "Challenge: " + nonce, "Expires: " + new Date(expires * 1000).toISOString()].join("\n");
      sqlite.prepare("INSERT INTO challenges VALUES (?,?,?,?,?)").run(nonce, address, origin, message, expires);
      return {nonce, message};
    },
    challenge(nonce: string, origin: string) {
      return sqlite.prepare("SELECT address, message FROM challenges WHERE nonce=? AND origin=? AND expires>?")
        .get(nonce, origin, seconds()) as {address: string; message: string} | undefined;
    },
    acceptChallenge(nonce: string, origin: string, address: string) {
      const elapsed = sqlite.prepare("DELETE FROM challenges WHERE nonce=? AND origin=? AND address=? AND expires>?")
        .run(nonce, origin, address, seconds());
      if (elapsed.changes !== 1) throw new RequestError(401, "Your sign-in challenge expired. Request a new one.");
      const token = randomBytes(32).toString("hex");
      sqlite.prepare("INSERT INTO sessions VALUES (?,?,?)").run(hash(token), address, seconds() + 86400);
      return token;
    },
    session(token?: string) {
      if (!token || !/^[0-9a-f]{64}$/.test(token)) return undefined;
      return (sqlite.prepare("SELECT address FROM sessions WHERE token=? AND expires>?").get(hash(token), seconds()) as {address: string} | undefined)?.address;
    },
    endSession(token: string) {
      sqlite.prepare("DELETE FROM sessions WHERE token=?").run(hash(token));
    },
    createTeam(address: string, name: string) {
      const id = randomUUID();
      sqlite.exec("BEGIN IMMEDIATE");
      try {
        sqlite.prepare("INSERT INTO teams VALUES (?,?)").run(id, name);
        sqlite.prepare("INSERT INTO members VALUES (?,?,'owner')").run(id, address);
        sqlite.exec("COMMIT");
        return id;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
    list(address: string) {
      return sqlite.prepare(`SELECT teams.id, teams.name, members.role, COALESCE(billing.status,'free') AS billing
        FROM teams JOIN members ON teams.id=members.teamId LEFT JOIN billing ON teams.id=billing.teamId
        WHERE members.address=? ORDER BY teams.name`).all(address);
    },
    team(id: string, address: string) {
      requireRole(id, address, ["owner", "editor", "viewer"]);
      return {
        members: sqlite.prepare("SELECT address,role FROM members WHERE teamId=? ORDER BY role,address").all(id),
        wallets: sqlite.prepare("SELECT address,label FROM wallets WHERE teamId=? ORDER BY label,address").all(id),
      };
    },
    setMember(id: string, caller: string, address: string, next: "editor" | "viewer" | "remove") {
      requireRole(id, caller, ["owner"]);
      if (role(id, address) === "owner") throw new RequestError(400, "The workspace owner cannot be removed or reassigned.");
      if (next === "remove") sqlite.prepare("DELETE FROM members WHERE teamId=? AND address=?").run(id, address);
      else sqlite.prepare(`INSERT INTO members VALUES (?,?,?) ON CONFLICT(teamId,address) DO UPDATE SET role=excluded.role`)
        .run(id, address, next);
    },
    setWallet(id: string, caller: string, address: string, label: string | null) {
      requireRole(id, caller, ["owner", "editor"]);
      if (label === null) sqlite.prepare("DELETE FROM wallets WHERE teamId=? AND address=?").run(id, address);
      else sqlite.prepare(`INSERT INTO wallets VALUES (?,?,?) ON CONFLICT(teamId,address) DO UPDATE SET label=excluded.label`)
        .run(id, address, label);
    },
    billing(id: string) {
      return sqlite.prepare("SELECT customer,subscription,status FROM billing WHERE teamId=?").get(id) as {customer: string; subscription: string | null; status: string | null} | undefined;
    },
    bindCustomer(id: string, customer: string) {
      sqlite.prepare("INSERT OR IGNORE INTO billing(teamId,customer) VALUES (?,?)").run(id, customer);
    },
    setBilling(id: string, customer: string, subscription: string | null, status: string) {
      sqlite.prepare("UPDATE billing SET subscription=?, status=? WHERE teamId=? AND customer=?")
        .run(subscription, status, id, customer);
    },
  };
}

let instance: ReturnType<typeof openTeams> | undefined;
export const sharedWorkspacesEnabled = () => process.env.LOOP_WORKSPACES_DISABLED !== "1";

export function teams() {
  if (!sharedWorkspacesEnabled()) throw new RequestError(503, "Shared workspaces are unavailable on this deployment.");
  return instance ??= openTeams();
}
