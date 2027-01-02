import { ESLint } from "eslint";
import { expect, test } from "vitest";
import { sameOriginJsonRejection } from "../app/api/same-origin-json";

function headers(values: Record<string, string>) {
  return { headers: new Headers(values) };
}

test("a cross-site request is rejected before its content type is considered", () => {
  expect(sameOriginJsonRejection(headers({
    "sec-fetch-site": "cross-site",
    "content-type": "application/json",
  }))).toBe("cross-site");
});

test("only an application/json body is accepted, including a charset parameter", () => {
  expect(sameOriginJsonRejection(headers({ "content-type": "application/json; charset=utf-8" }))).toBeNull();
  expect(sameOriginJsonRejection(headers({ "content-type": "text/plain" }))).toBe("not-json");
  expect(sameOriginJsonRejection(headers({}))).toBe("not-json");
});

const unguarded = `export async function POST(request: Request) {
  return Response.json(await request.json());
}
`;

const lintMessage =
  "Call readAuthenticatedJson() so a mutation route checks the session before reading the body and refuses JSON above authenticatedJsonByteLimit. The Cents webhook is the only route that skips this, because Cents calls it from another site.";

test("a new mutation route without the shared check fails lint", async () => {
  const eslint = new ESLint({ cwd: process.cwd() });
  const [result] = await eslint.lintText(unguarded, { filePath: "app/api/notes/route.ts" });
  expect(result?.messages.map((message) => message.message)).toEqual([lintMessage]);
});

test("a POST that only calls the old same-origin helper still fails lint", async () => {
  const eslint = new ESLint({ cwd: process.cwd() });
  const [result] = await eslint.lintText(
    `import { sameOriginJsonRejection } from "../same-origin-json";
export async function POST(request: Request) {
  sameOriginJsonRejection(request);
  return Response.json(await request.json());
}
`,
    { filePath: "app/api/notes/route.ts" },
  );
  expect(result?.messages.map((message) => message.message)).toEqual([lintMessage]);
});

test("the Cents webhook is the only POST allowed to skip the check", async () => {
  const eslint = new ESLint({ cwd: process.cwd() });
  const [result] = await eslint.lintText(unguarded, { filePath: "app/api/cents/webhook/route.ts" });
  expect(result?.messages.filter((message) => message.severity === 2)).toEqual([]);
});
