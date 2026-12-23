/** Sent on `window` after messages are marked read, so the badge counts again at once. */
export const CHAT_READ_EVENT = "evspot:chat-read";

export const announceChatRead = (): void => void window.dispatchEvent(new Event(CHAT_READ_EVENT));
