import { en, type Messages } from "./en";

/** Register new languages here. Each needs a locale file with every key from en.ts,
    and its id added to LANGUAGES in src-tauri/src/settings.rs. */
export const LANGUAGES: { id: string; label: string; messages: Messages }[] = [
  { id: "en", label: "English", messages: en },
];

export const messagesFor = (id: string): Messages =>
  (LANGUAGES.find((l) => l.id === id) ?? LANGUAGES[0]).messages;
