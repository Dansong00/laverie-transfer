import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { verifyFixture } from "../../e2e/verify-fixture.mjs";
import { verifySignInCode } from "../../staff/codes";

export const hangVerifyWorker = pathToFileURL(import.meta.filename);

async function hangUntilKilled() {
  const phone = process.env.HANG_VERIFY_PHONE;
  const code = process.env.HANG_VERIFY_CODE;
  const ready = process.env.HANG_VERIFY_READY;
  if (!phone || !code || !ready) throw new Error("Hang-verify worker is missing its test inputs");

  const fixture = verifyFixture(phone, () => {});
  globalThis.fetch = async (input, options) => {
    if (String(input).includes("VerificationCheck")) {
      writeFileSync(ready, "ready");
      await new Promise(() => {
        setInterval(() => {}, 1 << 30);
      });
    }
    return fixture(input, options);
  };

  await verifySignInCode(phone, code);
}

if (process.env.HANG_VERIFY_READY) {
  hangUntilKilled().catch(error => {
    console.error(error);
    process.exit(1);
  });
}
