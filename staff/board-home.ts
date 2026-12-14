import type { StoreId } from "../db/stores";

export const boardCookie = "laverie_board";
/** About 400 days, the longest a browser will keep a cookie. */
export const boardCookieMaxAge = 60 * 60 * 24 * 400;

export function boardStore(value: string | undefined): StoreId {
  return value === "east_village" || value === "soho" ? value : "soho";
}

export function boardHome(value: string | undefined) {
  return `/board?store=${boardStore(value)}`;
}
