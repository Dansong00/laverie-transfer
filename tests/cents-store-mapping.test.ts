import { afterEach, expect, test, vi } from "vitest";
import { storeMapping } from "../cents/order-fields";

afterEach(() => {
  vi.unstubAllEnvs();
});

test("maps both configured Cents store IDs", () => {
  vi.stubEnv("CENTS_STORE_ALLOWLIST", '{"soho":101,"east_village":102}');
  expect([...storeMapping()]).toEqual([["101", "soho"], ["102", "east_village"]]);
});

test("accepts an explicit empty store allowlist", () => {
  vi.stubEnv("CENTS_STORE_ALLOWLIST", "{}");
  expect(storeMapping()).toEqual(new Map());
});

test("accepts a partial mapping of known store IDs", () => {
  vi.stubEnv("CENTS_STORE_ALLOWLIST", '{"east_village":102}');
  expect([...storeMapping()]).toEqual([["102", "east_village"]]);
});

test.each([
  ["unset", undefined],
  ["blank", ""],
  ["whitespace", "   "],
  ["invalid JSON", "{"],
  ["array", "[]"],
  ["null", "null"],
  ["non-object", "true"],
  ["unknown internal store", '{"warehouse":101}'],
  ["unknown extra store", '{"soho":101,"east_village":102,"warehouse":103}'],
  ["blank store ID", '{"soho":""}'],
  ["duplicate Cents store ID", '{"soho":101,"east_village":101}'],
] as const)("rejects an invalid %s store allowlist", (_label, value) => {
  if (value === undefined) delete process.env.CENTS_STORE_ALLOWLIST;
  else vi.stubEnv("CENTS_STORE_ALLOWLIST", value);
  expect(() => storeMapping()).toThrow();
});
