# Gpower CRM — Automated Desktop Updates & Release Guide

Desktop updates are now **fully automated**. You no longer need to build locally or drag-and-drop installer files onto GitHub manually.

---

## One-Time Setup (Required Once for Automatic Cloud Builds)

For GitHub Actions to build and publish the Windows installer automatically:

1. Open **GitHub → Repository → Settings → Secrets and variables → Actions → New repository secret**:
   [github.com/mynameisishmeal/Gpower-new/settings/secrets/actions](https://github.com/mynameisishmeal/Gpower-new/settings/secrets/actions)
2. Add **either**:
   - **`ENV_LOCAL`** — paste the full contents of your `.env.local` file (easiest), **OR**
   - Both **`MONGODB_URI`** and **`NEXTAUTH_SECRET`** (plus optional **`ONLINE_URI`**).

Once saved, every release builds and publishes automatically in the cloud.

---

## How to Send an Update to Desktop Users (1 Step)

### Option A: Double-click `SEND_UPDATE.bat` (Windows)
1. Double-click **`SEND_UPDATE.bat`** in the project folder.
2. Pick **Patch** (`2.7.0 → 2.7.1`) or **Minor** (`2.7.0 → 2.8.0`), optionally type a short summary, and press Enter.
3. The script automatically:
   - Runs TypeScript (`tsc --noEmit`) and ESLint checks
   - Bumps `package.json` and `package-lock.json`
   - Commits all changes and creates tag `v<version>`
   - Pushes `master` and `v<version>` to GitHub
   - Triggers `.github/workflows/release.yml`, which builds `Gpower-CRM-Setup-<version>.exe`, `latest.yml`, and `.blockmap` and publishes the GitHub Release automatically

### Option B: Single Terminal Command
```powershell
npm run release:patch          # Bug-fix release (e.g. 2.7.0 -> 2.7.1)
npm run release:minor          # Feature release (e.g. 2.7.0 -> 2.8.0)
npm run release                # Interactive assistant
```

### Option C: GitHub Desktop Only
1. Bump `"version"` in `package.json` (e.g., `"2.7.1"`).
2. Commit and click **Push origin** in GitHub Desktop.
3. GitHub Actions automatically detects that `v2.7.1` is not published yet, builds the Windows installer, and publishes the release.

### Option D: Build & Publish Directly from This PC (Optional)
If you want to build on your local PC (bundling your local `.env.local`) and upload directly to GitHub without the browser:
1. Create a private `.env.release` file in the project root (ignored by Git) containing a GitHub Personal Access Token with `repo` scope:
   ```env
   GH_TOKEN=github_pat_...
   ```
2. Run:
   ```powershell
   npm run release:local
   ```

---

## What Happens on Desktop Users' Computers

- Gpower CRM Desktop checks GitHub Releases automatically 5 seconds after startup and every **1 hour** while running (and users can also click **Updates → Check for Updates** anytime).
- When a newer version is published, it downloads in the background and prompts users with **Restart & Apply Update** (or installs automatically when they close the app).
- Track release builds anytime at: [github.com/mynameisishmeal/Gpower-new/actions](https://github.com/mynameisishmeal/Gpower-new/actions)
