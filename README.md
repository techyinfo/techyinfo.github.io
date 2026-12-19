# DJ Labs Launcher

A Windows-focused Tauri desktop launcher built around the supplied DJ Labs design. The included game cards are preview content; real titles appear when a catalog feed is configured.

The static website is published at [https://techyinfo.github.io/](https://techyinfo.github.io/) by the GitHub Pages workflow on pushes to `main`.
Visitors can browse and download game installers as guests; signing in is optional. The website hands installer downloads to the browser. The desktop launcher verifies the catalog checksum and starts the installer.

## Publishing games

You do not need to run or rent a server. For public, free downloads, use a public GitHub repository: attach each Windows `.exe` or `.msi` installer to a GitHub Release, and keep `catalog.json` in the repository. GitHub hosts both the game files and catalog. The launcher does not process payments.

Use the raw file URL as the catalog feed, in this form:

```text
https://raw.githubusercontent.com/ACCOUNT/REPOSITORY/main/catalog.json
```

Use each release asset's direct download URL for `installerUrl`, for example:

```text
https://github.com/ACCOUNT/REPOSITORY/releases/download/v1.4.2/starlight-runner-setup.exe
```

GitHub Release assets are public in this setup, so anyone with the links can download them; each asset is limited to 2 GiB. itch.io can host larger or paid releases, while cloud storage/CDNs are alternatives if you later need private links or more control.

Catalog format:

```json
{
  "games": [
    {
      "id": "starlight-runner",
      "title": "Starlight Runner",
      "genre": "Arcade shooter",
      "version": "1.4.2",
      "description": "Pilot the DJ-1 fighter through distant sector belts.",
      "installerUrl": "https://downloads.example.com/starlight-runner-1.4.2.exe",
      "installerType": "exe",
      "sha256": "REPLACE_WITH_64_HEX_CHARACTERS",
      "glyph": "SR",
      "accent": "#214b5a"
    }
  ]
}
```

In the launcher, open **Settings**, paste the raw `catalog.json` URL, and choose **Save & Load**. Publish a new installer and update its catalog `version`, URL, and SHA-256 whenever you release a game update. Players can then run the updated installer from **Updates** or the game card. Installer UI and installation locations are controlled by each game's setup program; after installation, players enter the full game `.exe` path on its card to enable **Play**.

Use the SHA-256 of the exact installer file hosted at the URL (PowerShell: `Get-FileHash .\game-setup.exe -Algorithm SHA256`). The launcher requires HTTPS and verifies the checksum before running an installer.

## Account login and website

The optional passwordless email-code sign-in is available from the account button on the desktop launcher and static website. Users enter their email, receive a one-time code, then enter it to sign in or create an account. Guests can browse and download without an account. Supabase handles accounts and sessions, so you do not need to operate an authentication server.

1. Create a Supabase project and copy its **Project URL** and **anon/public key** (never use the `service_role` secret in a website or desktop app).
2. Put those values in `auth-config.js` as `SUPABASE_URL` and `SUPABASE_ANON_KEY`.
3. In Supabase **Authentication → Providers → Email**, enable email sign-in. In the email templates used for sign-in and signup, include `{{ .Token }}` so users receive the six-digit code (for example: `Your DJ Labs sign-in code is {{ .Token }}`).
4. Configure custom SMTP in Supabase for dependable delivery to your users, then deploy the static website files using GitHub Pages or another static host.

The browser stores the Supabase session locally and refreshes it while the user is signed in. The public anon key is expected to be visible in frontend code; keep all service-role keys private. Login requires internet access.

## Development

Install Node.js, Rust, and the Tauri Windows prerequisites, then run:

```sh
npm install
npm run dev
```

Create a Windows installer with `npm run build` on a Windows machine with the Tauri prerequisites installed. Replace the temporary DJ Labs mark with the supplied studio icon in the Tauri bundle configuration when it is available.

## Publishing the desktop installer

Push a version tag such as `v0.1.0` to build the Windows NSIS installer and publish it as a GitHub Release. The website's **Download Windows App** links always point to the latest release installer.
