/**
 * Terms of Service and Privacy Notice shown in the launcher.
 *
 * IMPORTANT: this is a plain-language template written for the app as it exists today. Before public
 * release, fill in the three constants below and have a lawyer review both documents. Bump
 * TERMS_VERSION whenever either text changes; everyone is then asked to accept again.
 */
export const TERMS_VERSION = "2026-11-29b";
export const LAST_UPDATED = "29 November 2026";

/** Fill these in. Lines that depend on an empty value are left out of the documents. */
export const CONTACT_EMAIL = "";
export const OPERATOR_NAME = "";
export const GOVERNING_LAW = ""; // e.g. "the laws of the Republic of Moldova"

export interface LegalSection { title: string; body: string[] }
export interface LegalDoc { title: string; sections: LegalSection[] }

const contact = (): string[] => (CONTACT_EMAIL ? [`Questions? Contact ${OPERATOR_NAME || "us"} at ${CONTACT_EMAIL}.`] : []);

export const TERMS: LegalDoc = {
  title: "Terms of Service",
  sections: [
    {
      title: "1. About Seraph Client",
      body: [
        "Seraph Client (\"Seraph\") is a free launcher and client for Minecraft: Java Edition.",
        "NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.",
        "Minecraft is a trademark of Mojang Synergies AB. Seraph does not include or distribute Minecraft game files.",
      ],
    },
    {
      title: "2. What you need",
      body: [
        "You need your own copy of Minecraft: Java Edition. You sign in with your Microsoft account, and Minecraft's own terms and the Minecraft EULA continue to apply to your use of the game.",
      ],
    },
    {
      title: "3. Using Seraph",
      body: [
        "You may use Seraph for personal use. Do not copy, resell or redistribute Seraph under a misleading name, and do not use it to harm others or to break the rules of the servers you play on.",
        "Seraph does not contain cheats and is not meant to be used to gain an unfair advantage. You are responsible for following the rules of any server you join.",
      ],
    },
    {
      title: "Friends and chat rules",
      body: [
        "Do not harass, bully, threaten, scam or spam anyone, share illegal or sexual content, or pretend to be someone else. You can block and report players. Accounts that break these rules can be suspended.",
      ],
    },
    {
      title: "4. Mods and third-party content",
      body: [
        "Seraph can download mods and modpacks from third parties such as Modrinth. Those items belong to their authors and are covered by their own licenses.",
        "Seraph checks downloads against the checksum published by the source, but it cannot guarantee that third-party content is safe, working or suitable. Install it at your own risk and only from sources you trust.",
      ],
    },
    {
      title: "5. No warranty",
      body: [
        "Seraph is provided \"as is\" and \"as available\", without warranties of any kind. It is in active development and may contain bugs, which could for example affect your game files or worlds. Keep backups of anything you care about.",
      ],
    },
    {
      title: "6. Limitation of liability",
      body: [
        "To the extent the law allows, the makers of Seraph are not liable for any loss or damage arising from your use of Seraph, including lost game data, account problems or problems caused by third-party mods.",
      ],
    },
    {
      title: "7. Changes and ending use",
      body: [
        "We may update Seraph and these terms. When the terms change in a meaningful way, you will be asked to accept them again. You can stop using Seraph at any time by uninstalling it.",
      ],
    },
    ...(GOVERNING_LAW ? [{ title: "8. Governing law", body: [`These terms are governed by ${GOVERNING_LAW}.`] }] : []),
    ...(contact().length ? [{ title: "Contact", body: contact() }] : []),
  ],
};

export const PRIVACY: LegalDoc = {
  title: "Privacy Notice",
  sections: [
    {
      title: "In short",
      body: [
        "Seraph does not include analytics or tracking, and it only sends data to a server run by Seraph if you create a Seraph account for Friends. Otherwise what Seraph stores stays on your PC.",
      ],
    },
    {
      title: "What Seraph stores on your PC",
      body: [
        "Your settings, your instances and the mods installed in them, and a log file used for troubleshooting (it never contains passwords or sign-in tokens).",
        "For each account you add: your Minecraft username, your account ID and the web address of your skin. Your Microsoft sign-in token is kept in Windows Credential Manager, protected by your Windows account.",
      ],
    },
    {
      title: "Signing in",
      body: [
        "Sign-in happens on Microsoft's own web page in your browser. Seraph never sees or stores your password. After you sign in, Seraph exchanges the result with Microsoft, Xbox Live and Minecraft services to confirm you own the game and to load your profile.",
        "You can remove an account at any time from the account menu; this deletes its stored sign-in token from your PC.",
      ],
    },
    {
      title: "Connections Seraph makes",
      body: [
        "Like any app that uses the internet, the services below can see your IP address when Seraph contacts them, and their own privacy policies apply to what they do with it.",
        "Microsoft and Xbox Live (login.microsoftonline.com, xboxlive.com): sign-in. Minecraft services (api.minecraftservices.com, textures.minecraft.net): your profile and skin. Modrinth (api.modrinth.com, cdn.modrinth.com): searching, downloading and checking mods, and mod icons. A launcher update address, if the update check is turned on.",
      ],
    },
    {
      title: "Friends service (optional)",
      body: [
        "If you create a Seraph account, the service (hosted on Cloudflare) stores your username, a salted hash of your password, your privacy settings, when you were last online, a short activity text, your friends, requests and block list, your public chat key and your encrypted chat messages. If you add a recovery email, only a keyed hash of it is stored; the address is passed to Brevo (an email provider) to send you codes.",
        "Chat messages are end-to-end encrypted and deleted after 30 days. The service can still see who messaged whom and when. If someone reports a player, their launcher sends the reason, any note and up to the last 20 messages it can read, unencrypted; these are kept for up to 180 days so they can be reviewed. Network addresses are used briefly to limit abuse.",
        "Deleting your account removes your account, friends, block list, keys, email hash, messages and the reports you made. Reports about you are kept until they expire.",
      ],
    },
    {
      title: "Advertising",
      body: [
        "Seraph currently shows no advertising. If ads are ever added, this notice will be updated before they appear, and where the law requires it you will be asked for your consent.",
      ],
    },
    {
      title: "Your choices",
      body: [
        "You can remove accounts, clear the download cache in Settings, or delete Seraph's data folder at any time. Uninstalling Seraph removes the app; its data folder can be deleted separately.",
        "Minecraft accounts for younger players are managed through Microsoft's family settings. If you are below the age at which you can agree to this notice yourself in your country, please ask a parent or guardian.",
      ],
    },
    {
      title: "Changes",
      body: [`This notice was last updated on ${LAST_UPDATED}. If it changes in a meaningful way you will be asked to accept it again.`, ...contact()],
    },
  ],
};
