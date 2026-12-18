// A catalog number as compared and searched (#164): lowercased, with spaces
// and dashes (any Unicode dash) dropped, so `CS 9914`, `cs-9914` and `cs9914`
// are one. Everything else is kept. Blank or missing is null.
export const catalogKey = (value: string | null | undefined): string | null => {
  if (value == null) return null;
  const key = value.toLowerCase().replace(/[\s\p{Pd}]+/gu, '');
  return key || null;
};
