"use client";

import { useEffect } from "react";
import type { StoreId } from "../../db/stores";
import { boardCookie, boardCookieMaxAge } from "../../staff/board-home";

export function RememberBoard({ store }: { store: StoreId }) {
  useEffect(() => {
    document.cookie = `${boardCookie}=${store}; Path=/; Max-Age=${boardCookieMaxAge}; SameSite=Lax; Secure`;
  }, [store]);
  return null;
}
