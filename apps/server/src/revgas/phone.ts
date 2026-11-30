/**
 * Normalizes a Brazilian phone to DDD + number (10 or 11 digits), as accepted by
 * RevGás `GET /customers?phone=`. Strips formatting and the country code 55.
 * Only strips "55" when the number is long enough to carry it (12–13 digits),
 * so DDD 55 (RS) numbers stay intact.
 */
export function normalizePhone(raw: string): string | null {
  let digits = raw.replace(/\D/g, "");
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith("55")) {
    digits = digits.slice(2);
  }
  return digits.length === 10 || digits.length === 11 ? digits : null;
}

/**
 * A mobile number with and without the ninth digit (WhatsApp and RevGás keep some old numbers
 * without it). Only for mobiles: the 8-digit part starts with 6–9. The given form comes first.
 */
export function ninthDigitVariants(phone: string): string[] {
  if (phone.length === 10 && /[6-9]/.test(phone[2]!)) return [phone, `${phone.slice(0, 2)}9${phone.slice(2)}`];
  if (phone.length === 11 && phone[2] === "9" && /[6-9]/.test(phone[3]!)) return [phone, `${phone.slice(0, 2)}${phone.slice(3)}`];
  return [phone];
}
