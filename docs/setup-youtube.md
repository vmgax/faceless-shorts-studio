# Connect your YouTube channel

You need your own Google Cloud project. It's free and takes about 15 minutes. You can skip this and
upload finished videos by hand.

Google renames menus from time to time; these names are from December 2026.

1. **Project.** Sign in to [console.cloud.google.com](https://console.cloud.google.com) with the account that
   manages your channel, and create a new project. Any name works.
2. **APIs.** In **APIs & Services → Library**, enable **YouTube Data API v3** and **YouTube Analytics API**.
3. **Consent screen.** In **Google Auth platform → Branding**, click **Get started**. Audience: **External**.
   Then add your own Google account under **Audience → Test users**.
4. **Client.** In **Clients → Create client**, choose **Desktop app**, then **Download JSON**.
5. **Save it** as `.secrets/client_secret.json` in this folder. Never commit it or paste it into chat.
6. **Sign in:** `python3 tools/youtube.py auth`. Pick your channel. On the "Google hasn't verified this app"
   screen, choose **Advanced**, then continue: the app is your own.
7. **Check:** `python3 tools/youtube.py whoami` should name your channel.

**Sign-ins end after 7 days while your Google app is in "Testing".** To avoid that, publish it
(**Audience → Publish app**; Google may ask for a home page and privacy policy), set
`youtube.app_in_testing` to `false` in `studio.json`, and run `auth` again.

**Uploads stuck on private?** Google can lock uploads from API projects it hasn't audited to private. Test with
one Short first. If yours is locked, publish it by hand in YouTube Studio or request an audit from Google.

For detailed exports, `python3 tools/analytics.py auth` then `pull` writes read-only stats to `analytics/`.

To remove access: [myaccount.google.com/permissions](https://myaccount.google.com/permissions), then delete
the token files in `.secrets/`.
