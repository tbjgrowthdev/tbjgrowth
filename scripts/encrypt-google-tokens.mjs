#!/usr/bin/env node
// One-off migration: encrypts the Google OAuth tokens in "GoogleIntegration"
// that were stored before lib/google-token-crypto.ts existed (plaintext).
//
// Usage (see docs/runbooks/google-token-encryption.md for the full order):
//   node scripts/encrypt-google-tokens.mjs            # dry run: reports only
//   node scripts/encrypt-google-tokens.mjs --apply    # encrypts plaintext rows
//   node scripts/encrypt-google-tokens.mjs --decrypt  # rollback: back to plaintext
//
// Needs DIRECT_URL (or DATABASE_URL) and INTEGRATION_ENCRYPTION_KEY, which
// must be the same key the deployed Worker uses, or the app can't read the
// result. Before --apply the script decrypts a test value with that key, and
// after writing it reads every row back and checks it decrypts to the
// original. Each row is updated inside a transaction with the row locked, so
// a token refresh by the app at the same moment can't be overwritten.
//
// Never prints tokens. Doesn't write any backup file (a file of plaintext
// tokens would be a new leak); the backup is a Neon branch made first.

import "dotenv/config";
import pg from "pg";
import { decryptTokenWithKey, encryptTokenWithKey, isEncryptedToken, keyFromBase64 } from "./lib/token-format.mjs";

const args = new Set(process.argv.slice(2));
for (const arg of args) {
  if (!["--apply", "--decrypt"].includes(arg)) {
    console.error(`Unknown option ${arg}`);
    process.exit(1);
  }
}
if (args.has("--apply") && args.has("--decrypt")) {
  console.error("Pass --apply or --decrypt, not both.");
  process.exit(1);
}
const mode = args.has("--apply") ? "apply" : args.has("--decrypt") ? "decrypt" : "dry-run";

const connectionString = process.env.DIRECT_URL || process.env.DATABASE_URL;
if (!connectionString) {
  console.error("Set DIRECT_URL (or DATABASE_URL) to the target database.");
  process.exit(1);
}
let key;
try {
  key = keyFromBase64(process.env.INTEGRATION_ENCRYPTION_KEY);
  // Round-trip check, so a bad key fails here and not halfway through.
  if (decryptTokenWithKey(encryptTokenWithKey("self-test", key), key) !== "self-test") throw new Error("key self-test failed");
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

const client = new pg.Client({ connectionString });
await client.connect();
console.log(`Database: ${new URL(connectionString).host}`);
console.log(`Mode: ${mode}`);

let changed = 0;
try {
  const { rows } = await client.query('SELECT id, "accessToken", "refreshToken" FROM "GoogleIntegration"');
  console.log(`Rows: ${rows.length}`);
  for (const row of rows) {
    const state = (v) => (isEncryptedToken(v) ? "encrypted" : "plaintext");
    console.log(`  ${row.id}: accessToken ${state(row.accessToken)}, refreshToken ${state(row.refreshToken)}`);
    // Every encrypted value must decrypt with this key, in every mode.
    for (const field of ["accessToken", "refreshToken"]) {
      if (isEncryptedToken(row[field])) {
        try {
          decryptTokenWithKey(row[field], key);
        } catch {
          throw new Error(`${row.id}.${field} does not decrypt with this INTEGRATION_ENCRYPTION_KEY. Stopping; nothing changed.`);
        }
      }
    }
  }
  if (mode === "dry-run") {
    console.log("Dry run: nothing changed. Re-run with --apply to encrypt.");
  } else {
    for (const { id } of rows) {
      await client.query("BEGIN");
      try {
        const { rows: locked } = await client.query(
          'SELECT "accessToken", "refreshToken" FROM "GoogleIntegration" WHERE id = $1 FOR UPDATE',
          [id],
        );
        if (locked.length === 0) {
          await client.query("ROLLBACK");
          continue;
        }
        const current = locked[0];
        const plain = {
          accessToken: decryptTokenWithKey(current.accessToken, key),
          refreshToken: decryptTokenWithKey(current.refreshToken, key),
        };
        const next = {};
        for (const field of ["accessToken", "refreshToken"]) {
          const encrypted = isEncryptedToken(current[field]);
          if (mode === "apply" && !encrypted) next[field] = encryptTokenWithKey(plain[field], key);
          if (mode === "decrypt" && encrypted) next[field] = plain[field];
        }
        if (Object.keys(next).length === 0) {
          await client.query("ROLLBACK");
          console.log(`  ${id}: already ${mode === "apply" ? "encrypted" : "plaintext"}, skipped`);
          continue;
        }
        await client.query(
          'UPDATE "GoogleIntegration" SET "accessToken" = $2, "refreshToken" = $3, "updatedAt" = now() WHERE id = $1',
          [id, next.accessToken ?? current.accessToken, next.refreshToken ?? current.refreshToken],
        );
        // Read back inside the transaction and check before committing.
        const { rows: after } = await client.query('SELECT "accessToken", "refreshToken" FROM "GoogleIntegration" WHERE id = $1', [id]);
        for (const field of ["accessToken", "refreshToken"]) {
          if (decryptTokenWithKey(after[0][field], key) !== plain[field]) throw new Error(`${id}.${field} failed the read-back check`);
          if ((mode === "apply") !== isEncryptedToken(after[0][field])) throw new Error(`${id}.${field} is not in the expected format`);
        }
        await client.query("COMMIT");
        changed++;
        console.log(`  ${id}: ${mode === "apply" ? "encrypted" : "decrypted"} and verified`);
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    }
    console.log(`Done: ${changed} row(s) changed.`);
  }
} catch (error) {
  console.error(`Error: ${error.message}`);
  process.exitCode = 1;
} finally {
  await client.end();
}
