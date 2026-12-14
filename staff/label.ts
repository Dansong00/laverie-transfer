// Staff are shown as a first name plus the last initial. A single name stays as it is.
export function staffLabel(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "";
  const first = parts[0];
  if (parts.length === 1) return first;
  const initial = Array.from(parts[parts.length - 1])[0];
  return initial ? `${first} ${initial}.` : first;
}
