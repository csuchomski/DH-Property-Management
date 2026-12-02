// The Messages menu badge recounts when this event fires (after reading or sending a message).
export const UNREAD_EVENT = "dh:unread";
export const recountUnread = () => window.dispatchEvent(new Event(UNREAD_EVENT));
