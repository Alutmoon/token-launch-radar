// LaunchScope entry point (Node 22, standard library only).
//
// Reads the sealed snapshot (default /input/snapshot.json, or --input <file|dir>), scores
// every pre-token protocol with the v5 model in lib/model.ts (size curve + category ridge
// + ln(chains) for value, a logistic record model for launch odds), and writes the
// entry's outputs:
//
//   /output/board.json     the ranked board: every pre-token protocol, watchlist covered
//   /output/data.js        the same board as window.RADAR for the dashboard page
//   /output/dashboard/    a copy of this repository's dashboard/
//   /output/screenshots/  a copy of this repository's screenshots/
//   /output/dossier.json  the judge's dossier, built by vendor/makefun-board.ts
//
// The program is deterministic: the same snapshot bytes always produce the same output
// bytes, so the grader's two runs agree. It reads nothing but the snapshot and this
// repository's own files, and it never touches the network.
//
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { boardIssue, buildRadar, dataScript, MODEL_VERSION, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const repoRoot = fileURLToPath(new URL('.', import.meta.url));

/** Read a `--name value` or `--name=value` argument, else the fallback. */
function option(name: string, fallback: string): string {
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === `--${name}` && i + 1 < argv.length) return argv[i + 1]!;
    if (a.startsWith(`--${name}=`)) return a.slice(name.length + 3);
  }
  return fallback;
}

function fail(message: string): never {
  process.stderr.write(`launchscope: ${message}\n`);
  process.exit(1);
}

const inputPath = option('input', '/input');
const snapshotPath = inputPath.endsWith('.json') ? inputPath : join(inputPath, 'snapshot.json');
if (!existsSync(snapshotPath)) {
  fail(`no snapshot at ${snapshotPath}: pass --input <snapshot.json|directory> or mount the sealed /input`);
}
const outDir = option('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(snapshotPath, 'utf8'));
// The model checksum: the first 8 hex of the sha256 of lib/model.ts + main.ts, so the
// dashboard names the exact code that built it.
const modelChecksum = createHash('sha256')
  .update(readFileSync(join(repoRoot, 'lib', 'model.ts')))
  .update(readFileSync(join(repoRoot, 'main.ts')))
  .digest('hex')
  .slice(0, 8);
const { board, data } = buildRadar(snapshot, modelChecksum);
const issue = boardIssue(snapshot, board);
if (issue !== null) fail(`the model wrote a board the gate refuses: ${issue}`);

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(outDir, 'data.js'), dataScript(data));

/**
 * Copy a directory's regular files into `to`, skipping dot-names and recursing into
 * subdirectories. Returns the copied paths, relative to `from`, in sorted order.
 */
function copyTree(from: string, to: string, prefix = ''): string[] {
  const copied: string[] = [];
  if (!existsSync(from)) return copied;
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from).sort()) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    const rel = prefix === '' ? name : `${prefix}/${name}`;
    if (statSync(src).isDirectory()) {
      copied.push(...copyTree(src, join(to, name), rel));
    } else if (statSync(src).isFile()) {
      copyFileSync(src, join(to, name));
      copied.push(rel);
    }
  }
  return copied;
}

const dashFiles = copyTree(join(repoRoot, 'dashboard'), join(outDir, 'dashboard'));
if (!dashFiles.includes('index.html')) fail('dashboard/ holds no index.html');
if (!dashFiles.some((f) => f.endsWith('.css'))) fail('dashboard/ holds no stylesheet');
if (!dashFiles.some((f) => f.endsWith('.js'))) fail('dashboard/ holds no script');

const shotFiles = copyTree(join(repoRoot, 'screenshots'), join(outDir, 'screenshots')).filter(
  (f) => /\.(png|jpg|jpeg)$/i.test(f),
);
if (shotFiles.length < 3) {
  fail(`screenshots/ holds ${shotFiles.length} image${shotFiles.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view`);
}
const badName = shotFiles.find((f) => !/^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/.test(f));
if (badName !== undefined) fail(`screenshots/${badName}: a name is letters, digits and . _ -, 1 to 128 characters`);

// The dossier is written last: the scorer rebuilds it from this /output and compares bytes.
writeFileSync(
  join(outDir, 'dossier.json'),
  buildDossier(outDir, {
    text_max_bytes: 65_536,
    screenshots: { max: 4, max_bytes: 524_288 },
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);

process.stdout.write(
  `launchscope: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored\n` +
    `launchscope: model ${MODEL_VERSION} checksum ${modelChecksum}\n` +
    `launchscope: wrote ${join(outDir, 'board.json')}, ${join(outDir, 'data.js')}, ${join(outDir, 'dashboard')} (${dashFiles.length} files), ` +
    `${join(outDir, 'screenshots')} (${shotFiles.length} images) and ${join(outDir, 'dossier.json')}\n`,
);
