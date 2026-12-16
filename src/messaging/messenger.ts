// a text message from a customer, already taken out of the messenger's own format
export type IncomingText = {
  chatId: number;
  text: string;
};

export type IncomingUpdate = {
  updateId: number;
  // null for updates the bot does not answer, like stickers or edited messages
  message: IncomingText | null;
};

// messengers resend a message when they are not sure it arrived, so each one is handled only once
export interface UpdateLog {
  // true the first time an update id is seen, false for a repeat
  markSeen(updateId: number): Promise<boolean>;
}

// what the bot needs from a messenger. telegram is one, whatsapp would be another
export interface Messenger {
  send(chatId: number, text: string): Promise<void>;
}
