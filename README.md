# Tim van Zanten - Portfolio

A project portfolio for Tim van Zanten, built with Flask.

## Features

✨ **Simple & Clean** - White background, elegant design
📱 **Responsive** - Works on desktop, tablet, and mobile
⚡ **Fast** - Images automatically downscaled and optimized
♾️ **Infinite Scroll** - Loads more images as you scroll
🎨 **2-Column Grid** - With plenty of whitespace and random spacing
📝 **Image Captions** - Add titles and descriptions to your images with a JSON file

## Setup

### 1. Install Dependencies

```bash
pip install -r requirements.txt
```

### 2. Add Projects

The easiest way to add and manage projects is through `/admin`. The editor can upload a cover image and gallery media, edit project details, and publish changes to GitHub. See [Manage Projects](#manage-projects) for the required environment variables.

Project data can also be edited directly in `captions.json`. Project descriptions support an optional `description_nl` field; when it is filled in, Dutch visitors see that saved version while English visitors see `description`. In `/admin`, the Dutch description can be auto-translated from English, then reviewed and edited before the project is saved:

```json
{
    "photo1.jpg": {
        "title": "My Amazing Project",
        "description": "This is a description of the project.\n\nYou can use multiple lines.\nJust use \\n for line breaks."
    },
    "photo2.png": {
        "title": "Another Cool Thing",
        "description": "Description here..."
    }
}
```

Projects are ordered by date, newest first. Each has a server-rendered detail page with its description and gallery.

### English and Dutch

Public pages use the language saved in the `site_language` cookie, or fall back to the visitor's browser language preference. Dutch is selected when a Dutch preference is present; otherwise the site uses English. Visitors can switch languages using the EN/NL links without reloading the page. The site does not request location access.

Interface copy and its English/Dutch variants are stored in `site-translations.json`. Use **Website translations** in `/admin` to search and edit either version, draft Dutch text with the auto-translate button, and publish reviewed changes. Project titles and metadata are not translated; project descriptions use their separately saved, editable `description_nl` field. Names in links, emphasized or quoted text, and URLs are preserved during project-description auto-translation. Visitors only receive saved translations for interface and project descriptions; page views do not call a translation service. Auto-translation uses a free service limited to 5,000 characters per day, so larger batches may need to be retried after the daily limit resets. Third-party embeds remain controlled by their own providers.

### Manage Projects

Open `/admin` to add, edit, group, or remove portfolio projects without editing JSON directly. Project descriptions support Markdown links, bold, italic, lists, and a live preview. Add Instagram, YouTube, or webpage embed URLs in the project's embedded-content field, one per line; arbitrary HTML is not accepted. YouTube videos attempt muted autoplay, but Instagram controls playback and browsers may require user interaction. Other sites must permit iframe embedding. The editor accepts up to eight gallery files per save: images are optimized to WebP, while MP4/WebM files remain videos and autoplay muted inline in the portfolio and carousel. Each selected image or video can have its own destination URL; leave it blank to use the project URL. Images are limited to 16 MB each, videos to 50 MB each, and a save to 60 MB total. Saving commits the data and media assets and pushes them to the configured branch. A Render service configured to deploy from that branch will then publish the update.

Configure these environment variables on the server (for Render, use the service's Environment page):

- `ADMIN_PASSWORD` - password for `/admin`.
- `PUBLIC_CONTACT_EMAIL` - address returned by the drawing challenge after the visitor has spent at least nine seconds, drawn at least three strokes in two or more colors, and completed a small proof-of-work check. Keep it in the host's environment settings; it is not included in page HTML or structured metadata.
- `CONTACT_DRAWINGS_DB_PATH` - optional SQLite file path; defaults to `/var/data/contact-drawings.sqlite3`. Mount a persistent Render disk at `/var/data` so public gallery submissions survive deploys and restarts.
- `SECRET_KEY` - a long, random value used to protect the admin session.
- `GITHUB_TOKEN` - a GitHub token with Contents write access to this repository. Keep it in the host's secret environment settings; never commit it.
- `GITHUB_REPOSITORY` - optional `owner/repository` override; defaults to `timvanzantenspa-collab/portfolio`.
- `GIT_BRANCH` - optional push target; defaults to the checked-out branch, or `main` when the checkout is detached.

The root `render.yaml` configures the existing Render web service named `portfolio`, prompts for `PUBLIC_CONTACT_EMAIL` without storing it in Git, and mounts a 1 GB persistent disk at `/var/data`. Sync the Blueprint in Render after pushing; a persistent disk may incur a charge. Enter the email only in Render's Environment settings.

When `GITHUB_TOKEN` is set, the editor publishes atomic commits through the GitHub API, so the app does not need a local Git remote. The token needs Contents read/write permission and access to the target branch; failed publishing leaves project files untouched. For local use without a token, set `ADMIN_PASSWORD` and `SECRET_KEY` before starting Flask; local Git credential-manager authentication is used instead.

The drawing challenge removes the contact address from rendered pages and only returns it from a no-cache server endpoint after the challenge checks pass. A successful drawing earns a one-time email-reveal token that expires after five minutes. Completed drawings are published indefinitely in `/drawings`; each flower stores strokes and its submission date, without an email address or visitor identity. The server limits challenge starts to 10 and email reveals to 5 per hour per IP or session. For these limits it separately keeps HMACs of IP and session identifiers; they expire after an hour and are cleaned up on the next challenge API request. Raw IP addresses are not stored, and rate-limit records are not linked to drawings. Honeypot form fields and a 12-bit SHA-256 proof-of-work check add friction for automated scrapers but cannot stop a determined bot. Both `PUBLIC_CONTACT_EMAIL` and persistent drawing storage must be configured before the challenge is available.

If `/api/contact/challenge/start` returns `not_configured`, set a valid `PUBLIC_CONTACT_EMAIL` in the Render service's Environment settings and redeploy. If `/api/contact/garden` returns `garden_unavailable`, verify the persistent disk is mounted at `/var/data` and the configured SQLite path is writable; the app intentionally does not fall back to ephemeral storage.

### 3. Run the Server

```bash
python app.py
```

Then open: http://127.0.0.1:5005

## How It Works

- **Image Optimization**: Images are converted to WebP and downscaled to a maximum width of 500px on demand, when requested
- **Smart Caching**: Processed images are cached in `static/.cache/`
- **Infinite Scroll**: New images load automatically as you scroll down
- **Project Galleries**: Group images and videos under projects, with optional links per asset
- **Searchable Project Pages**: Each published project has a server-rendered page linked from the homepage and sitemap
- **Project Editor**: Manage project details and media at `/admin`
- **About Page**: Read about Tim and access resume links at `/about`
- **English and Dutch**: Public pages display saved, editable translations selected by the visitor's language preference

## Tips

- Higher resolution original images give better results after downscaling
- Add images in any size - they'll be optimized automatically
- No need to restart the server when adding new images
- Cached versions are stored in `static/.cache/` (can be deleted to force reprocessing)
- Project media and captions are managed through the editor or the corresponding JSON files.

## File Structure

```
Portfolio/
├── app.py              # Flask backend
├── captions.json       # Image titles and descriptions
├── requirements.txt    # Python dependencies
├── static/             # Your images go here
│   ├── language.js     # Browser language selection and page translation
│   └── .cache/         # Auto-generated optimized images (ignore this)
└── templates/
    ├── index.html      # Portfolio homepage
    └── project.html    # Searchable project detail page
```

Enjoy your portfolio! 🎉
