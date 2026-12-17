#!/usr/bin/env node
/**
 * Automated Desktop Release & Update Sender for Gpower CRM
 *
 * Usage:
 *   node scripts/release.js                         (interactive prompt)
 *   node scripts/release.js patch                   (auto patch bump + push to trigger GitHub Actions)
 *   node scripts/release.js minor -m "New features" (auto minor bump + commit message)
 *   node scripts/release.js 2.7.0 --local           (bump, push, and build/publish locally)
 *
 * Options:
 *   -m, --message <text>   Short release summary included in the commit & tag message
 *   --local                Build Windows installer locally and publish via GH_TOKEN (or .env.release)
 *   --skip-checks          Skip TypeScript and ESLint verification
 *   --allow-branch         Allow releasing from a branch other than master
 *   --dry-run              Preview actions without modifying files or pushing
 */

const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const REPO_URL = 'https://github.com/mynameisishmeal/Gpower-new';
const IS_WIN = process.platform === 'win32';
const VALID_BUMP_RE = /^(patch|minor|major|\d+\.\d+\.\d+)$/;

function loadEnvReleaseFile() {
  const envReleasePath = path.join(ROOT, '.env.release');
  if (!fs.existsSync(envReleasePath)) return;
  try {
    const content = fs.readFileSync(envReleasePath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eqIdx = line.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = line.slice(0, eqIdx).trim();
      let val = line.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (key && !process.env[key]) {
        process.env[key] = val;
      }
    }
  } catch (err) {
    console.warn('Warning: Could not read .env.release:', err.message);
  }
}

function runGit(args, options = {}) {
  const res = spawnSync('git', args, {
    cwd: ROOT,
    stdio: options.capture ? 'pipe' : 'inherit',
    encoding: 'utf8',
    shell: false,
  });
  if (res.error) throw res.error;
  if (!options.allowFail && res.status !== 0) {
    const detail = options.capture ? (res.stderr || res.stdout || '').trim() : '';
    throw new Error(`git ${args.join(' ')} failed (exit ${res.status})${detail ? `: ${detail}` : ''}`);
  }
  return res;
}

function runNpm(args, options = {}) {
  const cmd = IS_WIN ? 'npm.cmd' : 'npm';
  const res = spawnSync(cmd, args, {
    cwd: ROOT,
    stdio: options.capture ? 'pipe' : 'inherit',
    encoding: 'utf8',
    shell: IS_WIN,
    env: options.env || process.env,
  });
  if (res.error) throw res.error;
  if (!options.allowFail && res.status !== 0) {
    throw new Error(`npm ${args.join(' ')} failed (exit ${res.status})`);
  }
  return res;
}

function runNpx(args, options = {}) {
  const cmd = IS_WIN ? 'npx.cmd' : 'npx';
  const res = spawnSync(cmd, args, {
    cwd: ROOT,
    stdio: 'inherit',
    encoding: 'utf8',
    shell: IS_WIN,
    env: options.env || process.env,
  });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(`npx ${args.join(' ')} failed (exit ${res.status})`);
  }
  return res;
}

function runNode(scriptPath) {
  const res = spawnSync(process.execPath, [scriptPath], {
    cwd: ROOT,
    stdio: 'inherit',
    shell: false,
  });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(`node ${scriptPath} failed (exit ${res.status})`);
  }
}

function readPackageVersion() {
  const pkgPath = path.join(ROOT, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  return pkg.version;
}

function computeNextVersion(currentVersion, bump) {
  if (/^\d+\.\d+\.\d+$/.test(bump)) {
    return bump;
  }
  const parts = currentVersion.split('.').map((n) => parseInt(n, 10));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    throw new Error(`Invalid current version in package.json: "${currentVersion}"`);
  }
  const [major, minor, patch] = parts;
  if (bump === 'major') return `${major + 1}.0.0`;
  if (bump === 'minor') return `${major}.${minor + 1}.0`;
  if (bump === 'patch') return `${major}.${minor}.${patch + 1}`;
  throw new Error(`Unsupported version bump: "${bump}"`);
}

function parseArgs(argv) {
  const parsed = {
    bump: null,
    message: '',
    local: false,
    skipChecks: false,
    allowBranch: false,
    dryRun: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--local') {
      parsed.local = true;
    } else if (arg === '--skip-checks') {
      parsed.skipChecks = true;
    } else if (arg === '--allow-branch') {
      parsed.allowBranch = true;
    } else if (arg === '--dry-run') {
      parsed.dryRun = true;
    } else if (arg === '-m' || arg === '--message') {
      parsed.message = argv[++i] || '';
    } else if (!arg.startsWith('-') && !parsed.bump) {
      parsed.bump = arg.trim();
    }
  }
  return parsed;
}

function ask(rl, question) {
  return new Promise((resolve) => rl.question(question, (ans) => resolve(ans.trim())));
}

async function promptMissingOptions(opts, currentVersion) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    console.log('');
    console.log('======================================================');
    console.log('   Gpower CRM - Automated Desktop Update Publisher');
    console.log('======================================================');
    console.log(`Current version: v${currentVersion}`);
    console.log('');

    if (!opts.bump) {
      const nextPatch = computeNextVersion(currentVersion, 'patch');
      const nextMinor = computeNextVersion(currentVersion, 'minor');
      const nextMajor = computeNextVersion(currentVersion, 'major');
      console.log('Choose update type:');
      console.log(`  1) Patch  -> v${nextPatch} (bug fixes) [Default]`);
      console.log(`  2) Minor  -> v${nextMinor} (new features / major updates)`);
      console.log(`  3) Major  -> v${nextMajor} (breaking changes)`);
      console.log('  Or type an exact version (e.g. 2.7.1)');
      const choice = await ask(rl, '\nSelect [1/2/3 or x.y.z]: ');
      if (!choice || choice === '1' || choice.toLowerCase() === 'patch') {
        opts.bump = 'patch';
      } else if (choice === '2' || choice.toLowerCase() === 'minor') {
        opts.bump = 'minor';
      } else if (choice === '3' || choice.toLowerCase() === 'major') {
        opts.bump = 'major';
      } else {
        opts.bump = choice;
      }
    }

    if (!opts.message) {
      opts.message = await ask(rl, 'Release summary (optional, press Enter to skip): ');
    }

    if (!opts.local) {
      console.log('');
      console.log('Publish method:');
      console.log('  1) GitHub Actions Cloud Auto-Release (Recommended - zero local build wait) [Default]');
      console.log('  2) Build & Publish from this PC (bundles local .env.local directly)');
      const modeChoice = await ask(rl, '\nSelect [1/2]: ');
      if (modeChoice === '2') {
        opts.local = true;
      }
    }
  } finally {
    rl.close();
  }
}

async function main() {
  loadEnvReleaseFile();
  const opts = parseArgs(process.argv.slice(2));
  const currentVersion = readPackageVersion();

  if (!opts.bump) {
    await promptMissingOptions(opts, currentVersion);
  }

  if (!VALID_BUMP_RE.test(opts.bump)) {
    console.error(`Error: Invalid version/bump "${opts.bump}". Use patch, minor, major, or x.y.z.`);
    process.exit(1);
  }

  const branch = runGit(['rev-parse', '--abbrev-ref', 'HEAD'], { capture: true }).stdout.trim();
  if (branch !== 'master' && !opts.allowBranch) {
    console.error(`Error: Currently on branch "${branch}". Switch to "master" or pass --allow-branch.`);
    process.exit(1);
  }

  const nextVersion = computeNextVersion(currentVersion, opts.bump);
  const tagName = `v${nextVersion}`;

  // Ensure tag does not already exist locally or on origin
  const localTag = runGit(['tag', '-l', tagName], { capture: true }).stdout.trim();
  if (localTag === tagName) {
    console.error(`Error: Git tag "${tagName}" already exists locally. Choose a newer version.`);
    process.exit(1);
  }
  const remoteTag = runGit(['ls-remote', '--tags', 'origin', `refs/tags/${tagName}`], {
    capture: true,
    allowFail: true,
  }).stdout.trim();
  if (remoteTag) {
    console.error(`Error: Git tag "${tagName}" already exists on origin. Choose a newer version.`);
    process.exit(1);
  }

  console.log('');
  console.log(`Release Plan: v${currentVersion} -> ${tagName}`);
  console.log(`Mode: ${opts.local ? 'Local Build & Publish' : 'GitHub Actions Cloud Auto-Release'}`);
  if (opts.message) console.log(`Summary: ${opts.message}`);
  console.log('');

  if (opts.dryRun) {
    console.log('[DRY RUN] No files were changed and nothing was pushed.');
    return;
  }

  // Step 1: Verify code quality before releasing
  if (!opts.skipChecks) {
    console.log('==> [1/5] Running TypeScript type check...');
    runNpx(['tsc', '--noEmit']);
    console.log('==> [2/5] Running ESLint check...');
    runNpm(['run', 'lint']);
  } else {
    console.log('==> Skipping TypeScript and ESLint checks (--skip-checks).');
  }

  // Step 2: Bump package.json & package-lock.json version
  console.log(`==> [3/5] Bumping version to ${nextVersion}...`);
  runNpm(['version', opts.bump, '--no-git-tag-version']);

  // Step 3: Commit & Tag
  console.log('==> [4/5] Committing and tagging release...');
  runGit(['add', '-A']);

  // Safety guard: never commit local secret env files
  const staged = runGit(['diff', '--cached', '--name-only'], { capture: true }).stdout.trim();
  const forbiddenFiles = staged
    .split(/\r?\n/)
    .filter((f) => /^\.env(\.|$)/i.test(path.basename(f)) && path.basename(f) !== '.env.local.example');
  if (forbiddenFiles.length > 0) {
    runGit(['reset', 'HEAD', '--', ...forbiddenFiles]);
    throw new Error(`Aborted: Refusing to commit secret env files: ${forbiddenFiles.join(', ')}`);
  }

  const commitTitle = opts.message
    ? `Release ${tagName}: ${opts.message}`
    : `Release ${tagName}`;

  if (staged.length > 0) {
    runGit(['commit', '-m', commitTitle]);
  }
  runGit(['tag', '-a', tagName, '-m', commitTitle]);

  // Step 4: Push branch and tag
  console.log(`==> [5/5] Pushing ${branch} and ${tagName} to GitHub...`);
  runGit(['push', 'origin', branch]);
  runGit(['push', 'origin', tagName]);

  if (!opts.local) {
    console.log('');
    console.log('======================================================');
    console.log(`SUCCESS! ${tagName} pushed to GitHub.`);
    console.log('======================================================');
    console.log('GitHub Actions is now automatically building the Windows installer');
    console.log('and publishing it so desktop users receive the update.');
    console.log('');
    console.log(`Track build progress: ${REPO_URL}/actions`);
    console.log(`Published releases:   ${REPO_URL}/releases`);
    return;
  }

  // Local build & publish mode
  console.log('');
  console.log('==> Building Windows desktop installer locally...');
  runNode(path.join(ROOT, 'scripts', 'killApp.js'));
  runNpm(['run', 'build']);
  runNpx(['electron-builder', '--publish', 'never']);

  const distDir = path.join(ROOT, 'dist-electron');
  const artifactNames = [
    `Gpower-CRM-Setup-${nextVersion}.exe`,
    `Gpower-CRM-Setup-${nextVersion}.exe.blockmap`,
    'latest.yml',
  ];
  for (const name of artifactNames) {
    if (!fs.existsSync(path.join(distDir, name))) {
      throw new Error(`Expected build artifact missing in dist-electron/: ${name}`);
    }
  }

  const ghToken = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  if (ghToken) {
    console.log('==> Publishing single atomic release to GitHub Releases...');
    await publishLocalReleaseAtomically({
      token: ghToken,
      tagName,
      distDir,
      artifactNames,
    });
    console.log('');
    console.log(`SUCCESS! ${tagName} built and published directly to GitHub Releases.`);
    console.log(`View release: ${REPO_URL}/releases/tag/${tagName}`);
  } else {
    console.log('');
    console.log('======================================================');
    console.log(`Local installer built in dist-electron/ for ${tagName}.`);
    console.log('======================================================');
    console.log('To make local publish upload to GitHub automatically next time:');
    console.log('  Create a private .env.release file (gitignored) containing:');
    console.log('    GH_TOKEN=github_pat_your_token_here');
    console.log('');
    console.log('Or upload the 3 files from dist-electron/ to:');
    console.log(`  ${REPO_URL}/releases/new?tag=${tagName}`);
  }
}

async function publishLocalReleaseAtomically({ token, tagName, distDir, artifactNames }) {
  const apiBase = 'https://api.github.com/repos/mynameisishmeal/Gpower-new';
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'gpower-release-script',
  };

  let release;
  let createdAsDraft = false;
  const existingRes = await fetch(`${apiBase}/releases/tags/${encodeURIComponent(tagName)}`, {
    headers,
  });
  if (existingRes.ok) {
    release = await existingRes.json();
  } else {
    const createRes = await fetch(`${apiBase}/releases`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tag_name: tagName,
        name: `Gpower CRM ${tagName}`,
        draft: true,
        prerelease: false,
        generate_release_notes: true,
      }),
    });
    if (!createRes.ok) {
      throw new Error(`Failed to create GitHub Release (${createRes.status}): ${await createRes.text()}`);
    }
    release = await createRes.json();
    createdAsDraft = true;
  }

  const uploadUrlBase = release.upload_url.replace(/\{\?name,label\}$/, '');
  for (const name of artifactNames) {
    // Delete existing asset with same name if re-uploading
    const existingAsset = (release.assets || []).find((a) => a.name === name);
    if (existingAsset) {
      const delRes = await fetch(`${apiBase}/releases/assets/${existingAsset.id}`, {
        method: 'DELETE',
        headers,
      });
      if (!delRes.ok && delRes.status !== 404) {
        throw new Error(`Failed to delete existing asset ${name} (${delRes.status})`);
      }
    }

    const filePath = path.join(distDir, name);
    const buffer = fs.readFileSync(filePath);
    const contentType = name.endsWith('.yml') ? 'text/yaml' : 'application/octet-stream';
    console.log(`  Uploading ${name} (${buffer.length} bytes)...`);
    const uploadRes = await fetch(`${uploadUrlBase}?name=${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: {
        ...headers,
        'Content-Type': contentType,
        'Content-Length': String(buffer.length),
      },
      body: buffer,
    });
    if (!uploadRes.ok) {
      throw new Error(`Failed to upload ${name} (${uploadRes.status}): ${await uploadRes.text()}`);
    }
  }

  // Publish release atomically only AFTER all 3 artifacts (exe, blockmap, latest.yml) succeeded
  if (createdAsDraft || release.draft) {
    const publishRes = await fetch(`${apiBase}/releases/${release.id}`, {
      method: 'PATCH',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        draft: false,
        make_latest: 'true',
      }),
    });
    if (!publishRes.ok) {
      throw new Error(`Failed to publish draft release (${publishRes.status}): ${await publishRes.text()}`);
    }
  }
}

main().catch((err) => {
  console.error('\nRelease failed:', err.message || err);
  process.exit(1);
});
