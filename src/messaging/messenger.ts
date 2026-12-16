// a text message from a customer, already taken out of the messenger's own format
export type IncomingText = {
  chatId: number;
  text: string;
};

// what the bot needs from a messenger. telegram is one, whatsapp would be another
export interface Messenger {
  send(chatId: number, text: string): Promise<void>;
}
