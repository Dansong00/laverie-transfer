import { expect, test } from "vitest";
import { elapsedUpdatedSeconds, updatedAgoDelay, updatedAgoLabel } from "../app/ui/relative-time";

test("the updated label counts each second instead of jumping from now to five", () => {
  expect([0, 1, 2, 3, 4, 5].map(seconds => updatedAgoLabel("en", seconds))).toEqual([
    "Updated just now",
    "Updated 1 second ago",
    "Updated 2 seconds ago",
    "Updated 3 seconds ago",
    "Updated 4 seconds ago",
    "Updated 5 seconds ago",
  ]);
  expect(updatedAgoLabel("en", 120)).toBe("Updated 2 minutes ago");
  expect(updatedAgoLabel("en", 7200)).toBe("Updated 2 hours ago");
  expect([0, 1, 5, 60, 120, 3600, 7200].map(seconds => updatedAgoLabel("es", seconds))).toEqual([
    "Actualizado ahora",
    "Actualizado hace 1 segundo",
    "Actualizado hace 5 segundos",
    "Actualizado hace 1 minuto",
    "Actualizado hace 2 minutos",
    "Actualizado hace 1 hora",
    "Actualizado hace 2 horas",
  ]);
});

test("the label refreshes quickly while it is counting seconds, then settles", () => {
  expect(updatedAgoDelay(4)).toBe(1000);
  expect(updatedAgoDelay(90)).toBe(60_000);
  expect(updatedAgoDelay(3600)).toBe(3_600_000);
});

test("age follows the clock and does not go backwards", () => {
  const updatedAt = 1_700_000_000_000;
  expect(elapsedUpdatedSeconds(updatedAt, updatedAt + 4_900)).toBe(4);
  expect(elapsedUpdatedSeconds(updatedAt, updatedAt + 5_000)).toBe(5);
  expect(elapsedUpdatedSeconds(updatedAt, updatedAt - 2_000)).toBe(0);
});
