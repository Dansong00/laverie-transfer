const nonBreakingHyphen = "\u2011";
const nonBreakingSpace = "\u00A0";

export type CustomerDisplayInput = {
  firstName?: string | null;
  lastName?: string | null;
  lastInitial?: string | null;
};

export type CustomerDisplay = {
  primary: string;
  secondary: string;
};

function clean(value: string | null | undefined) {
  return value?.trim() ?? "";
}

// Full last name is the large label, with the first name on the line under it.
// Older rows that only stored a last initial keep today's "First L." as the
// large label and leave the small line empty, matching the signed-off cards.
export function displayCustomerName(input: CustomerDisplayInput): CustomerDisplay {
  const first = clean(input.firstName);
  const last = clean(input.lastName);
  const initial = clean(input.lastInitial);
  if (last) {
    return { primary: last.replaceAll("-", nonBreakingHyphen), secondary: first };
  }
  if (first && initial) return { primary: `${first}${nonBreakingSpace}${initial}.`, secondary: "" };
  if (first) return { primary: first, secondary: "" };
  if (initial) return { primary: `${initial}.`, secondary: "" };
  return { primary: "", secondary: "" };
}

export function customerAccessibleLabel(number: string, name: CustomerDisplay) {
  const primary = name.primary.replaceAll(nonBreakingSpace, " ").replaceAll(nonBreakingHyphen, "-");
  const person = [primary, name.secondary].filter(Boolean).join(", ");
  return ["#" + number, person].filter(Boolean).join(" ");
}
