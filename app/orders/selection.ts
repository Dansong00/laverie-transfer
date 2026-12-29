export function eligibleSelection(eligible: readonly string[], selected: readonly string[]) {
  const checked = new Set(selected);
  return eligible.filter(number => checked.has(number));
}
