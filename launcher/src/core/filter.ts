// Offensive words are shown as ***. Keep this list the same as server/filter.js.
const WORDS = ["fuck", "motherfucker", "shit", "bullshit", "bitch", "cunt", "asshole", "dick", "pussy", "bastard", "whore", "slut",
  "faggot", "nigger", "nigga", "retard", "pula", "pizda", "muie", "fut", "futu", "cacat", "curva", "coaie",
  "blyat", "suka", "cyka", "pizdec", "бля", "блять", "сука", "хуй", "пизда", "пиздец", "ебать"];
const LEET: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", $: "s" };
const normal = (s: string) => s.toLowerCase().replace(/[013457@$]/g, (c) => LEET[c]);
const stretch = (w: string) => [...w].map((c) => `${c}+`).join("");
const WHOLE = new RegExp(`^(?:${WORDS.map(stretch).join("|")})(?:s|es|ed|ing|er|ers)?$`, "u");

export const maskText = (text: string) => text.replace(/[\p{L}\p{N}@$]+/gu, (w) => (WHOLE.test(normal(w)) ? "***" : w));
