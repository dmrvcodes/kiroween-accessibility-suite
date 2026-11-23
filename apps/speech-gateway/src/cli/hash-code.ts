/**
 * Prints the scrypt hash of an access code for `SPEECH_GATEWAY_ACCESS_CODE_HASHES`.
 *
 *   pnpm --silent --filter @accessibility/speech-gateway hash-code --generate
 *     prints a new random code (stderr) and its hash (stdout)
 *   printf %s "$CODE" | pnpm --silent --filter @accessibility/speech-gateway hash-code
 *     hashes a code read from stdin
 *
 * The code is read from stdin, not from arguments, so it does not end up in shell history or
 * process listings. Only the hash goes to stdout; give the code to the invited tester directly.
 */
import { MAX_ACCESS_CODE_LENGTH } from "@accessibility/core/speech-protocol";
import { generateAccessCode, hashAccessCode } from "../auth/access-code-hash";

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : (chunk as Buffer));
  return Buffer.concat(chunks).toString("utf8");
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  let code: string;
  if (args.includes("--generate")) {
    code = generateAccessCode();
    process.stderr.write(`Access code (give this to the tester; it is not stored anywhere): ${code}\n`);
  } else if (args.length > 0) {
    throw new Error("Usage: hash-code [--generate]  (otherwise the code is read from stdin)");
  } else {
    if (process.stdin.isTTY) process.stderr.write("Type the access code, then press Ctrl-D:\n");
    code = (await readStdin()).trim();
  }
  if (code.length === 0 || code.length > MAX_ACCESS_CODE_LENGTH) {
    throw new Error(`The access code must be 1–${MAX_ACCESS_CODE_LENGTH} characters.`);
  }
  process.stdout.write(`${await hashAccessCode(code)}\n`);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : "hash-code failed"}\n`);
  process.exit(1);
});
