/** Bare digits of a phone in any format; null when nothing is left. */
export function phoneDigits(value: string | null | undefined): string | null {
  const digits = value?.replace(/\D/g, "") ?? "";
  return digits || null;
}

/**
 * The digit strings under which the same phone may be stored. Brazilian mobiles appear with and without the
 * ninth digit (the channel and the owner's address book disagree in both directions), and the owner often
 * types them without the country code. Landlines and foreign numbers keep their own form.
 */
export function phoneMatchVariants(digits: string): string[] {
  const variants = new Set([digits]);
  // A Brazilian number typed without the country code: area code, then 9 + 8 digits (mobile) or 8 digits.
  const full = /^[1-9]{2}(9\d{8}|[2-8]\d{7})$/.test(digits) ? `55${digits}` : digits;
  if (/^55\d{10,11}$/.test(full)) {
    const forms = [full];
    if (/^55\d{2}[6-9]\d{7}$/.test(full)) forms.push(`${full.slice(0, 4)}9${full.slice(4)}`);
    if (/^55\d{2}9[6-9]\d{7}$/.test(full)) forms.push(`${full.slice(0, 4)}${full.slice(5)}`);
    for (const form of forms) {
      variants.add(form);
      variants.add(form.slice(2));
    }
  }
  return [...variants];
}
