export const stores = { soho: "SoHo", east_village: "East Village" } as const;
export type StoreId = keyof typeof stores;
