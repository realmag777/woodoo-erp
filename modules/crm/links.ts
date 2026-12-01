// The tel: and mailto: targets of a contact's first phone and e-mail (user testing C16), checked
// so that only a number or an address ever becomes a link.

/** The first text of a list value (tags), or null. */
export function firstText(value: unknown): string | null {
  if (!Array.isArray(value)) return null;
  const text = value.find((item): item is string => typeof item === "string" && item.trim() !== "");
  return text?.trim() ?? null;
}

/** A phone number as a tel: target: digits and a leading +, nothing else. */
export function telHref(phone: string): string | null {
  const digits = phone.replace(/[^\d+]/g, "").replace(/(?!^)\+/g, "");
  return digits.replace(/\D/g, "").length >= 3 ? `tel:${digits}` : null;
}

/** An e-mail as a mailto: target, or null for anything that does not look like one. */
export function mailHref(email: string): string | null {
  return /^[^\s@<>"]+@[^\s@<>"]+$/.test(email) ? `mailto:${email}` : null;
}
