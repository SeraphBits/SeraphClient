import { api, type ChatMessage } from "./api";
import { open, type ChatKeys, type Opened } from "./e2ee";
import { rememberFriendKey } from "./chatKeys";

export type ReadMessage = ChatMessage & { opened: Opened | null };

/** Fetch and decrypt messages with one player. */
export async function fetchMessages(keys: ChatKeys, myId: string, friendId: string, friendKey: string | null, after: number): Promise<ReadMessage[]> {
  const { messages } = await api.friendsMessages(friendId, after);
  const seen = friendKey ? rememberFriendKey(myId, friendId, friendKey).seen : null;
  // Without a current key (a blocked player) the keys on the messages are used, to build a report.
  return Promise.all(messages.map(async (m) => ({
    ...m, opened: await open(keys, m, myId, friendId, seen ?? [m.mine ? m.recipientKey : m.senderKey]),
  })));
}
