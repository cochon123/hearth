/**
 * The conversation's words (the `chat` table): the message box and the timeline. Imported by the screens that use them, so they load with the chat.
 */
import table from "./compiled/en/chat";
import { domain } from "./runtime";

export const chat = domain("chat", table);
