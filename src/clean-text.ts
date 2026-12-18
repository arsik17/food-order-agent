// one cleanup for text that comes from outside: from a customer through telegram, or from the model in a free
// text field. it fixes how the text is written and keeps what it says: no escaping, no changed letters

// NFC only joins letters written in two parts, like "й" as "и" plus a mark. NFKC would also rewrite
// symbols, and "дом №5" would become "дом No5"
export function cleanText(text: string): string {
  return (
    text
      .normalize("NFC")
      .replace(/\r\n?/g, "\n")
      // spaces first, then invisible characters: a tab between two words must become a space, not vanish
      .replace(/[^\S\n]+/gu, " ")
      // control characters except the line break, and format characters: zero width, text direction marks.
      // a direction mark can make "Абая 10" show as another address in the crm
      .replace(/[\p{Cc}\p{Cf}]/gu, (char) => (char === "\n" ? char : ""))
      .replace(/ *\n */g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
  );
}

export const MAX_ADDRESS_LENGTH = 200;

// a link or an email has no place in a delivery address
const CONTACT =
  /https?:\/\/|www\.|\S+@\S+\.\S+|\b[a-z0-9-]{2,}\.(com|ru|kz|org|net|io|me|link|site|xyz|ly|to|app|dev)\b/i;

// the address is the one free text from the model that reaches people outside the chat: the restaurant and the
// courier read it. a link there could send them to a fake payment page, so such an address is refused whole.
// too long is refused whole too: a cut address is a wrong address
export function isAcceptableAddress(address: string): boolean {
  return address.length > 0 && address.length <= MAX_ADDRESS_LENGTH && !CONTACT.test(address);
}
