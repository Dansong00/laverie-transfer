export function sameOriginJsonRejection(request: Pick<Request, "headers">) {
  if (request.headers.get("sec-fetch-site") === "cross-site") return "cross-site" as const;
  const type = request.headers.get("content-type")?.split(";")[0]?.trim();
  if (type !== "application/json") return "not-json" as const;
  return null;
}
