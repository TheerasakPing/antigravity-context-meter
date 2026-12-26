import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve as resolvePath } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SRC_PLUGIN = join(__dirname, 'plugin');
const DEFAULT_DEST = join(homedir(), '.gemini', 'config', 'plugins', 'context-meter');

function parseArgs(argv) {
  const opts = { dest: DEFAULT_DEST, uninstall: false, noAvatarRule: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--uninstall') opts.uninstall = true;
    else if (arg === '--no-avatar-rule') opts.noAvatarRule = true;
    else if (arg === '--dest' && argv[i + 1]) {
      opts.dest = resolvePath(argv[i + 1]);
      i += 1;
    } else if (arg.startsWith('--dest=')) {
      opts.dest = resolvePath(arg.slice('--dest='.length));
    } else if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

function isExistingContextMeterDir(dir) {
  const manifest = join(dir, 'plugin.json');
  if (!existsSync(manifest)) return false;
  try {
    if (lstatSync(manifest).isSymbolicLink()) return false;
    const data = JSON.parse(readFileSync(manifest, 'utf-8'));
    return data && typeof data === 'object' && data.name === 'context-meter';
  } catch {
    return false;
  }
}

function validateTarget(target) {
  const resolved = resolvePath(target);
  const home = resolvePath(homedir());
  const parent = dirname(resolved);
  if (resolved === home || resolved === parent || resolved === resolvePath(__dirname)) {
    throw new Error(`Refusing unsafe destination path: ${resolved}`);
  }
  if (existsSync(resolved)) {
    const st = lstatSync(resolved);
    if (st.isSymbolicLink() || !st.isDirectory()) {
      throw new Error(`Refusing non-directory or symlink destination: ${resolved}`);
    }
    const entries = readdirSync(resolved);
    if (entries.length > 0 && !isExistingContextMeterDir(resolved)) {
      throw new Error(`Refusing to modify non-empty directory that is not context-meter: ${resolved}`);
    }
  }
  return resolved;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log('Usage: node install.mjs [--dest <dir>] [--no-avatar-rule] [--uninstall]');
    return;
  }

  const target = validateTarget(opts.dest);

  if (opts.uninstall) {
    if (!existsSync(target)) {
      console.log(`[Not Found] Nothing to remove at ${target}`);
      return;
    }
    rmSync(target, { recursive: true, force: true });
    console.log(`[Uninstalled] Removed ${target}`);
    console.log('Restart Antigravity once to complete removal.');
    return;
  }

  if (!existsSync(join(SRC_PLUGIN, 'plugin.json'))) {
    throw new Error(`Plugin source not found at ${SRC_PLUGIN}`);
  }

  if (existsSync(target)) {
    rmSync(target, { recursive: true, force: true });
  }
  mkdirSync(dirname(target), { recursive: true });
  cpSync(SRC_PLUGIN, target, { recursive: true });

  const rulePath = join(target, 'rules', 'AGENTS.md');
  if (opts.noAvatarRule) {
    rmSync(join(target, 'rules'), { recursive: true, force: true });
    console.log('[Option] Skipped chat avatar rule (--no-avatar-rule).');
  } else if (existsSync(rulePath)) {
    const badgeUri = pathToFileURL(join(target, 'assets', 'avatar_badge.png')).href;
    const ruleText = readFileSync(rulePath, 'utf-8');
    writeFileSync(rulePath, ruleText.replaceAll('{{AVATAR_BADGE_URI}}', badgeUri), 'utf-8');
  }

  console.log(`[Installed] context-meter v2.0.0 -> ${target}`);
  console.log('Next step: Restart Antigravity once, then open "Memory Context Usage" in the side pane.');
}

try {
  main();
} catch (err) {
  console.error(`[Error] ${err?.message || err}`);
  process.exit(1);
}
