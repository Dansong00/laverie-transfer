import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { ESLint } from "eslint";
import { expect, test } from "vitest";

const exec = promisify(execFile);

test("the first env file wins and existing process env stays put", async () => {
  const dir = await mkdtemp(join(tmpdir(), "laverie-env-"));
  const script = `
    import { loadLocalEnv } from ${JSON.stringify(join(process.cwd(), "db/load-env.mjs"))};
    loadLocalEnv();
    console.log(JSON.stringify({
      FROM_PROCESS: process.env.FROM_PROCESS,
      FROM_FILE: process.env.FROM_FILE,
      ONLY_LOCAL: process.env.ONLY_LOCAL,
      ONLY_DOTENV: process.env.ONLY_DOTENV,
    }));
  `;
  try {
    await writeFile(join(dir, ".env.local"), "FROM_PROCESS=local\nFROM_FILE=local\nONLY_LOCAL=local\n");
    await writeFile(join(dir, ".env"), "FROM_PROCESS=file\nFROM_FILE=file\nONLY_DOTENV=file\n");
    const { stdout } = await exec(
      process.execPath,
      ["--input-type=module", "-e", script],
      { cwd: dir, env: { ...process.env, FROM_PROCESS: "process" } },
    );
    expect(JSON.parse(stdout)).toEqual({
      FROM_PROCESS: "process",
      FROM_FILE: "local",
      ONLY_LOCAL: "local",
      ONLY_DOTENV: "file",
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("calling process.loadEnvFile outside loadLocalEnv fails lint", async () => {
  const eslint = new ESLint({ cwd: process.cwd() });
  const [result] = await eslint.lintText('process.loadEnvFile(".env");\n', {
    filePath: "scripts/forgotten-env.mjs",
  });
  expect(result?.messages.map((message) => message.message)).toEqual([
    "Call loadLocalEnv() so .env.local wins over .env and existing process env, including CI, stays untouched.",
  ]);
});
