/**
 * The words of what the house says back to the AI after a change (the `feedback` table). The AI always reads English: `packages/language` asks for these with the language left at English, and
 * shares the requirement words with the ledger's table (`./ledger`).
 */
import table from "./compiled/en/feedback";
import { domain } from "./runtime";

export const feedbackWords = domain("feedback", table);
