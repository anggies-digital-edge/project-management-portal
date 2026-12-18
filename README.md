# ADE Portal

A private work portal for Anggie's Digital Edge. It shows client boards, a calendar and insights, all read from and saved to Notion.

How it fits together:

- **GitHub Pages** hosts the website (index.html, logo.png, mark.png).
- **Supabase Auth** handles the sign-in. New sign-ups are switched off, so only the owner's account can get in.
- **Supabase Edge Function `notion`** is the only thing that talks to Notion. The Notion token is stored as a Supabase secret and never reaches the browser.
- **Supabase table `portal_config`** remembers which client boards are shown.

Files:

- `index.html`, `logo.png`, `mark.png`: the website
- `supabase/functions/notion/index.ts`: the Edge Function
- `setup.sql`: creates the settings table

Secrets the Edge Function needs (Supabase > Edge Functions > Secrets):

- `NOTION_TOKEN`: the Notion connection token
- `ALLOWED_EMAIL`: the one email allowed to use the portal

The publishable key inside index.html is meant to be public. Never put the Notion token or the Supabase secret key in this repository.
