// Gate self-check for token-radar-01. Run after main.ts:
//   MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot>
//   node check.mjs --out out --input <snapshot>
// Exits 0 only when all 7 gates pass. Node 22 standard library only.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { buildDossier } from './vendor/makefun-board.ts';

function opt(name, fallback) {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1];
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

const out = opt('out', 'out');
const inputArg = opt('input', '/tmp/makefun-kit/token-radar-01-kit/input/snapshot.json');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
const results = [];
function check(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${detail}`);
}

const snapshot = JSON.parse(readFileSync(inputFile, 'utf8'));
const snapSlugs = new Set(snapshot.protocols.map((p) => p.slug));

// Gate 1 — dashboard files: count, size, names, no network address.
{
  const files = [];
  const walk = (dir, rel) => {
    for (const n of readdirSync(dir)) {
      const p = join(dir, n);
      const s = statSync(p);
      if (s.isDirectory()) walk(p, `${rel}${n}/`);
      else files.push({ path: `${rel}${n}`, size: s.size });
    }
  };
  walk(join(out, 'dashboard'), '');
  const total = files.reduce((s, f) => s + f.size, 0);
  const badName = files.filter((f) => !/^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/.test(f.path.split('/').pop()));
  const withNet = [];
  for (const f of files) {
    const text = readFileSync(join(out, 'dashboard', f.path), 'utf8');
    if (/https?:\/\//.test(text)) withNet.push(f.path);
  }
  const hasHtml = files.some((f) => f.path.endsWith('.html'));
  const hasCss = files.some((f) => f.path.endsWith('.css'));
  const hasJs = files.some((f) => f.path.endsWith('.js'));
  check('1 dashboard_files', files.length <= 400 && total <= 4_194_304 && total <= 65_536 && badName.length === 0 && withNet.length === 0 && hasHtml && hasCss && hasJs,
    `${files.length} files, ${total} bytes (cap 65536 for judge text), bad names: ${badName.length}, files with http(s): ${withNet.join(',') || 'none'}, html/css/js: ${hasHtml}/${hasCss}/${hasJs}`);
}

// Gate 2 — board file.
let board;
{
  const raw = readFileSync(join(out, 'board.json'), 'utf8');
  const parsed = JSON.parse(raw);
  board = Array.isArray(parsed) ? parsed : parsed.rows;
  const badSlug = board.filter((r) => !snapSlugs.has(r.slug) || typeof r.name !== 'string' || r.name.length === 0);
  const badValue = board.filter((r) => !Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000);
  check('2 board_file', board.length >= 100 && board.length <= 4000 && raw.length <= 8_388_608 && badSlug.length === 0 && badValue.length === 0,
    `${board.length} rows, ${raw.length} bytes, bad slugs/names: ${badSlug.length}, bad values: ${badValue.length}`);
}

// Gate 3 — sorted by value.
{
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  const ranksOk = ranks.every((v, i) => v === i + 1);
  const mono = board.every((r, i) => i === 0 || r.implied_value_usd <= board[i - 1].implied_value_usd);
  const notAllEqual = board.length < 2 || board[0].implied_value_usd !== board[board.length - 1].implied_value_usd;
  check('3 sorted_by_value', ranksOk && mono && notAllEqual, `ranks 1..N: ${ranksOk}, monotone non-increasing: ${mono}, not all equal: ${notAllEqual}, top $${board[0].implied_value_usd}, bottom $${board[board.length - 1].implied_value_usd}`);
}

// Gate 4 — coverage.
{
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  check('4 coverage', missing.length === 0, `watchlist ${snapshot.watchlist.length - missing.length}/${snapshot.watchlist.length} covered${missing.length ? `, missing: ${missing.join(',')}` : ''}`);
}

// Gate 5 — farm steps.
{
  let bad = 0;
  let badExample = '';
  for (const r of board) {
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) { bad++; badExample = `${r.slug}: ${r.farm_steps?.length} steps`; break; }
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) { bad++; badExample = `${r.slug}: step ${t.length} chars`; break; }
    }
    if (bad) break;
  }
  check('5 farm_steps', bad === 0, bad === 0 ? `${board.length} rows, every row 3-12 steps of 20-600 chars` : badExample);
}

// Gate 6 — screenshots.
{
  const dir = join(out, 'screenshots');
  const names = existsSync(dir) ? readdirSync(dir).filter((n) => !n.startsWith('.')).sort() : [];
  let detail = `${names.length} images`;
  let ok = names.length >= 3 && names.length <= 4;
  for (const n of names) {
    const buf = readFileSync(join(dir, n));
    const isPng = buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50;
    const isJpeg = buf.length > 2 && buf[0] === 0xff && buf[1] === 0xd8;
    let w = 0, h = 0;
    if (isPng && buf.length >= 24) { w = buf.readUInt32BE(16); h = buf.readUInt32BE(20); }
    if (isJpeg) {
      // Scan JPEG markers for the SOF segment carrying dimensions.
      let i = 2;
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) break;
        const marker = buf[i + 1];
        const len = buf.readUInt16BE(i + 2);
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          h = buf.readUInt16BE(i + 5); w = buf.readUInt16BE(i + 7); break;
        }
        i += 2 + len;
      }
    }
    const dimsOk = (isPng || isJpeg) && Math.max(w, h) <= 1440 && Math.min(w, h) >= 800;
    if (!dimsOk || buf.length > 524_288) ok = false;
    detail += `; ${n} ${isPng ? 'png' : isJpeg ? 'jpeg' : 'unknown'} ${w}x${h} ${buf.length}B`;
  }
  check('6 screenshots', ok, detail);
}

// Gate 7 — dossier matches rebuild, byte for byte.
{
  const stored = readFileSync(join(out, 'dossier.json'));
  const rebuilt = Buffer.from(buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));
  check('7 dossier_matches', stored.equals(rebuilt), `dossier ${stored.length} bytes, rebuilt ${rebuilt.length} bytes, byte-identical: ${stored.equals(rebuilt)}`);
}

const failed = results.filter((r) => !r.ok).length;
console.log(failed === 0 ? `ALL ${results.length} GATES PASS` : `${failed} of ${results.length} gates FAILED`);
process.exit(failed === 0 ? 0 : 1);
