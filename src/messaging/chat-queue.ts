// runs the messages of one chat one after another, while different chats run in parallel.
// without it two quick messages both read the same pending order, and the second one cancels the first.
// it holds inside one process: several instances need a lock in the database or a queue keyed by chat
export type ChatQueue = <T>(chatId: number, task: () => Promise<T>) => Promise<T>;

export function createChatQueue(): ChatQueue {
  const tails = new Map<number, Promise<unknown>>();

  return async (chatId, task) => {
    const previous = tails.get(chatId) ?? Promise.resolve();
    // a failed task must not stop the next message of the same chat
    const result = previous.catch(() => {}).then(task);
    tails.set(chatId, result);
    try {
      return await result;
    } finally {
      // the last task of a chat removes it, so the map does not grow with every chat ever seen
      if (tails.get(chatId) === result) {
        tails.delete(chatId);
      }
    }
  };
}
