# Microsoft sign-in setup (Azure Client ID)

Seraph signs players in with the official Microsoft flow: their browser opens Microsoft's own page, and Seraph
never sees a password. For that, Microsoft needs to know your app. This is a one-time setup. Registering the app is free, but Microsoft now requires an Entra directory first, and creating one through Azure's free account signup asks for a card for identity verification (no charge unless you upgrade).

## 1. Register the app

1. Go to https://portal.azure.com and sign in with a Microsoft account (if you have no directory yet, Azure asks you to create one through its free account signup, which requires a card for identity verification).
2. Search for **App registrations** (under Microsoft Entra ID) and click **New registration**.
3. **Name:** `Seraph Client` (names containing words like Mojang, Minecraft, Microsoft or Xbox may be refused).
4. **Supported account types:** *Personal Microsoft accounts only*.
5. **Redirect URI:** platform *Mobile and desktop applications* (public client), value `http://localhost`.
6. Click **Register**.

## 2. Allow public client flows

Open **Authentication**, then **Advanced settings**, set **Allow public client flows** to **Yes**, and **Save**.

## 3. Copy the Client ID

On the **Overview** page, copy **Application (client) ID**. It is not a secret.
Paste it into `launcher/src-tauri/data/auth_config.json`:

```json
{ "clientId": "00000000-0000-0000-0000-000000000000" }
```

Restart the launcher (`npm run tauri dev` rebuilds automatically).

## 4. Get approved by Mojang

New apps are refused by Minecraft's services (HTTP 403, "Invalid app registration") until Mojang approves them.

1. Run the launcher and try **Add account** once. It will fail at the Minecraft step. This first attempt helps the review.
2. Submit the form at https://aka.ms/mce-reviewappid with your Client ID, Tenant ID (both on the Overview page), the app name and a short description.
3. Approval can take days to weeks. After it arrives, allow up to a day for it to take effect.

## Notes

- There is no client secret. Do not create one or add extra API permissions.
- Tokens are stored in Windows Credential Manager, never in plain files or logs.
