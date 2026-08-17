/**
 * Generates an AUTH_USERS entry. The password is never written anywhere — only
 * the scrypt hash is printed, so the value you paste into .env cannot be
 * reversed into the password.
 *
 *   npm run add-user                                   (masked prompts)
 *   printf 'alice\nhunter2hunter2\n' | npm run add-user (scripted)
 */
import { createInterface } from "node:readline";
import { Writable } from "node:stream";

import { hashPassword } from "../src/server/auth.js";

const MIN_LENGTH = 12;

function fail(message: string): never {
  console.error(`\n${message}`);
  process.exit(1);
}

/**
 * Reads username and password. At a terminal these are masked prompts; when
 * stdin is a pipe they are simply the first two lines, so the script can be
 * driven from setup tooling instead of hanging waiting for a TTY that is not
 * there. Confirmation only exists to catch typing mistakes, so it is asked for
 * interactively and skipped when the input is scripted.
 */
async function readCredentials(): Promise<{ username: string; password: string }> {
  if (!process.stdin.isTTY) {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
    const lines = Buffer.concat(chunks).toString("utf8").split(/\r?\n/);

    const username = (lines[0] ?? "").trim();
    const password = lines[1] ?? "";
    if (!username || !password) {
      fail("Piped input needs two lines: username, then password.");
    }
    return { username, password };
  }

  let muted = false;
  const gatedOutput = new Writable({
    write(chunk, _encoding, callback) {
      if (!muted) process.stdout.write(chunk);
      callback();
    },
  });

  // One interface for every prompt — opening several against the same stdin
  // loses input.
  const rl = createInterface({ input: process.stdin, output: gatedOutput, terminal: true });

  const ask = (question: string): Promise<string> =>
    new Promise((resolve) => rl.question(question, (answer) => resolve(answer.trim())));

  const askHidden = (question: string): Promise<string> =>
    new Promise((resolve) => {
      rl.question(question, (answer) => {
        muted = false;
        process.stdout.write("\n");
        resolve(answer);
      });
      // question() writes the prompt synchronously; everything after is hidden.
      muted = true;
    });

  const username = await ask("Username: ");
  const password = await askHidden("Password: ");
  const again = await askHidden("Confirm password: ");
  rl.close();

  if (password !== again) fail("Passwords do not match.");
  return { username, password };
}

const { username, password } = await readCredentials();

if (!username || /[:,\s]/.test(username)) {
  fail("Username is required and cannot contain ':', ',' or whitespace.");
}
if (password.length < MIN_LENGTH) {
  fail(`Password must be at least ${MIN_LENGTH} characters (got ${password.length}).`);
}

const { salt, hash } = await hashPassword(password);
const entry = `${username}:${salt.toString("hex")}:${hash.toString("hex")}`;

console.log("\nAdd this to AUTH_USERS in your .env (comma-separate multiple accounts):\n");
console.log(`AUTH_USERS=${entry}\n`);
console.log("The password itself is not stored anywhere — keep it in a password manager.");
