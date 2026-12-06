// Offensive-word filter for usernames and activity text. Chat is masked in the launcher
// (launcher/src/core/filter.ts) because the server cannot read it. Keep both lists the same.
const WORDS = ["fuck", "motherfucker", "shit", "bullshit", "bitch", "cunt", "asshole", "dick", "pussy", "bastard", "whore", "slut",
  "faggot", "nigger", "nigga", "retard", "pula", "pizda", "muie", "fut", "futu", "cacat", "curva", "coaie",
  "blyat", "suka", "cyka", "pizdec", "бля", "блять", "сука", "хуй", "пизда", "пиздец", "ебать"];
// Not allowed anywhere inside a username, even joined to other text.
const IN_NAMES = ["fuck", "shit", "nigger", "nigga", "faggot", "cunt", "bitch", "whore", "pizda", "muie", "porn", "hitler"];

const LEET = { 0: "o", 1: "i", 3: "e", 4: "a", 5: "s", 7: "t", "@": "a", $: "s" };
const normal = (s) => s.toLowerCase().replace(/[013457@$]/g, (c) => LEET[c]);
const stretch = (w) => [...w].map((c) => `${c}+`).join(""); // also catches "fuuuck"
const WHOLE = new RegExp(`^(?:${WORDS.map(stretch).join("|")})(?:s|es|ed|ing|er|ers)?$`, "u");
const INSIDE = new RegExp(IN_NAMES.map(stretch).join("|"), "u");

export const maskText = (text) => String(text).replace(/[\p{L}\p{N}@$]+/gu, (w) => (WHOLE.test(normal(w)) ? "***" : w));
export const badName = (name) =>
  INSIDE.test(normal(name.replace(/_/g, ""))) ||
  name.replace(/([a-z])([A-Z])/g, "$1_$2").split("_").some((p) => WHOLE.test(normal(p)) || WHOLE.test(normal(p.replace(/\d+$/, ""))));
