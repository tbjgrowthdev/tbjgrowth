#!/usr/bin/env node
// Creates the first SUPER_ADMIN account, or promotes an existing account to
// SUPER_ADMIN. This replaces the old "first login on an empty database
// becomes Super Admin" shortcut in lib/auth.ts: granting the top role now
// needs database credentials, not just reaching the public /login page.
//
// Usage:
//   npm run admin:create -- <email> [--name "Full Name"]
//   npm run admin:create -- <email> --promote
//
// Connects with DIRECT_URL (falling back to DATABASE_URL) from the
// environment or .env, the same database the Prisma CLI uses. Check which
// database that is before running (docs/deployment.md).
//
// Password: set SUPER_ADMIN_PASSWORD (at least 12 characters) for this one
// command, or leave it unset and a random password is generated and printed
// once. Change it from Profile after signing in, and turn on 2FA.
// --promote changes only the role of an existing account, never its password.

import "dotenv/config";
import { randomBytes, randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import pg from "pg";

const MIN_PASSWORD_LENGTH = 12;

function fail(message) {
  console.error(`Error: ${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  const args = { email: null, name: "System Admin", promote: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--promote") args.promote = true;
    else if (arg === "--name") args.name = argv[++i];
    else if (arg.startsWith("--")) fail(`unknown option ${arg}`);
    else if (!args.email) args.email = arg.trim();
    else fail(`unexpected argument ${arg}`);
  }
  return args;
}

const { email, name, promote } = parseArgs(process.argv.slice(2));
if (!email) fail('usage: npm run admin:create -- <email> [--name "Full Name"] [--promote]');
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(`"${email}" is not an email address`);
if (!name || !name.trim()) fail("--name needs a value");

const connectionString = process.env.DIRECT_URL || process.env.DATABASE_URL;
if (!connectionString) fail("set DIRECT_URL (or DATABASE_URL) to the target database");

const client = new pg.Client({ connectionString });
await client.connect();

try {
  const host = new URL(connectionString).host;
  console.log(`Database: ${host}`);

  const existing = await client.query('SELECT id, role FROM "User" WHERE email = $1', [email]);
  if (existing.rows.length > 0) {
    const user = existing.rows[0];
    if (!promote) {
      fail(`${email} already exists (role ${user.role}). Pass --promote to make it SUPER_ADMIN.`);
    }
    if (user.role === "SUPER_ADMIN") {
      console.log(`${email} is already SUPER_ADMIN. Nothing changed.`);
    } else {
      await client.query(
        `UPDATE "User" SET role = 'SUPER_ADMIN'::"Role", "updatedAt" = now() WHERE id = $1`,
        [user.id],
      );
      console.log(`Promoted ${email} from ${user.role} to SUPER_ADMIN. Password unchanged.`);
    }
  } else {
    if (promote) fail(`no account with email ${email} to promote`);

    const given = process.env.SUPER_ADMIN_PASSWORD;
    if (given !== undefined && given.length < MIN_PASSWORD_LENGTH) {
      fail(`SUPER_ADMIN_PASSWORD must be at least ${MIN_PASSWORD_LENGTH} characters`);
    }
    const password = given || randomBytes(18).toString("base64url");
    const hash = await bcrypt.hash(password, 10);

    // ON CONFLICT covers the gap between the check above and this insert:
    // the unique email index decides, so two runs can't both create it.
    const inserted = await client.query(
      `INSERT INTO "User" (id, email, name, password, role, "createdAt", "updatedAt")
       VALUES ($1, $2, $3, $4, 'SUPER_ADMIN'::"Role", now(), now())
       ON CONFLICT (email) DO NOTHING
       RETURNING id`,
      [randomUUID(), email, name.trim(), hash],
    );
    if (inserted.rows.length === 0) fail(`${email} was created by someone else just now. Nothing changed.`);

    console.log(`Created SUPER_ADMIN ${email}.`);
    if (!given) {
      console.log(`Temporary password (shown once): ${password}`);
    }
    console.log("Sign in at /login, change the password under Profile, and turn on 2FA.");
  }
} finally {
  await client.end();
}
