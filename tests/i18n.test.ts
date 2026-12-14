import { expect, test } from "vitest";
import { batchErrors } from "../i18n/batch-errors";
import { directoryErrors } from "../i18n/directory-errors";
import { translateApiError } from "../i18n/api-errors";
import { en } from "../i18n/en";
import { es } from "../i18n/es";
import { t } from "../i18n";
import { formatEasternTime } from "../i18n/dates";

test("every English string has a Spanish translation", () => {
  const english: Readonly<Record<string, string>> = en;
  for (const key of Object.keys(english)) {
    expect(es[key as keyof typeof es], key).toEqual(expect.any(String));
    expect(es[key as keyof typeof es].trim().length, key).toBeGreaterThan(0);
  }
  for (const [code, messages] of Object.entries({ ...batchErrors, ...directoryErrors })) {
    expect(messages.es, code).toEqual(expect.any(String));
    expect(messages.es.trim().length, code).toBeGreaterThan(0);
    expect(messages.en.trim().length, code).toBeGreaterThan(0);
  }
});

test("profile store copy speaks to the signed-in person", () => {
  expect(t("en", "profileStoreValue")).toBe(
    "You're not tied to a specific store. You switch boards to work SoHo or East Village.",
  );
  expect(t("es", "profileStoreValue")).toBe(
    "No tienes una tienda asignada. Cambias de tablero para trabajar en SoHo o East Village.",
  );
});

test("English and Spanish messages preserve the same substitution fields", () => {
  const fields = (message: string) => (message.match(/\{\w+\}/g) ?? []).sort();
  const english: Readonly<Record<string, string>> = en;
  for (const [key, message] of Object.entries(es)) {
    expect(fields(message), key).toEqual(fields(english[key]));
  }
});

test("eastern timestamps use the translated zone label", () => {
  const at = new Date("2026-12-02T00:13:00Z");
  const clock = (language: string) => new Intl.DateTimeFormat(language, {
    timeZone: "America/New_York", timeStyle: "short",
  }).format(at);
  expect(formatEasternTime("en", at)).toBe(`${clock("en-US")}\u00a0${t("en", "easternTime")}`);
  expect(formatEasternTime("es", at)).toBe(`${clock("es-US")}\u00a0${t("es", "easternTime")}`);
});

test("substitutions preserve staff-entered text verbatim", () => {
  const name = "Sam {name} $&";
  expect(t("es", "staffConfirmDisable", { name })).toBe(
    "¿Deshabilitar la cuenta de Sam {name} $& y cerrar su sesión en todos los dispositivos?",
  );
});

test("API codes use the requested language and keep order identifiers literal", () => {
  const orders = "SO-{orders}-$&";
  expect(translateApiError("es", { error: "BATCH_ORDERS_INELIGIBLE", values: { orders } }))
    .toBe("Estos pedidos ya no son elegibles: " + orders);
  for (const { en, es } of Object.values(batchErrors)) {
    expect(es.match(/\{\w+\}/g)?.sort()).toEqual(en.match(/\{\w+\}/g)?.sort());
  }
});

test("unknown API codes and historical failures keep the server's English explanation", () => {
  expect(translateApiError("es", { error: "NEW_CODE", message: "Try again tomorrow." }))
    .toBe("Try again tomorrow.");
  expect(translateApiError("es", { error: "That number is already registered." }))
    .toBe("That number is already registered.");
});
