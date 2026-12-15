/** PDF text has line breaks in odd places, so text is compared with every run of whitespace as one space. */
export const squash = (text: string) => text.replace(/\s+/g, " ").trim();

/** The first words of a text, for a label. Cut between words and marked as cut. */
export function shorten(text: string, limit = 50): string {
  const words = squash(text);
  if (words.length <= limit) return words;
  const cut = words.lastIndexOf(" ", limit);
  return `${words.slice(0, cut > 0 ? cut : limit).replace(/[,;:]$/, "")}...`;
}

/** Text that says there are no liens, in common wordings. */
export const deniesLiens =
  /\b(no|not|without|free of|free from|clear of|free and clear|never|zero)\b[^.;]{0,60}\b(liens?|encumbrances?|encumbered|mortgages?|judge?ments?)\b|\bunencumbered\b|\bfree and clear\b/i;
