#!/usr/bin/env node
// Validate data/btc.json and data/mstr.json before they are committed.
//
// These files are the only link between update-data.js and the site: the page
// fetches them verbatim and builds every chart, signal and projection from
// them. A truncated or malformed file would be served to anyone who loads the
// app, so it is checked here rather than discovered by a visitor.
//
// Exit 0 = safe to commit. Exit 1 = do not commit.

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', 'data');
const DAY = 86400000;

const problems = [];

function read(name) {
    const p = path.join(DATA_DIR, name);
    if (!fs.existsSync(p)) { problems.push(`${name}: missing`); return null; }
    try {
        const v = JSON.parse(fs.readFileSync(p, 'utf8'));
        if (!Array.isArray(v)) { problems.push(`${name}: not an array`); return null; }
        return v;
    } catch (e) {
        problems.push(`${name}: unparseable (${e.message})`);
        return null;
    }
}

// Shared shape checks. `tsKey`/`valKey` differ between the two files:
// btc.json is {ts, price}, mstr.json is {x, y}.
function check(name, rows, tsKey, valKey, minRows) {
    if (!rows) return;

    if (rows.length < minRows) {
        problems.push(`${name}: only ${rows.length} rows, expected at least ${minRows}`);
        return;
    }

    let badShape = 0, nonPositive = 0, outOfOrder = 0;
    let prevTs = -Infinity;
    for (const r of rows) {
        const ts = r?.[tsKey], v = r?.[valKey];
        if (typeof ts !== 'number' || !isFinite(ts) || typeof v !== 'number' || !isFinite(v)) {
            badShape++;
            continue;
        }
        if (v <= 0) nonPositive++;
        if (ts < prevTs) outOfOrder++;
        prevTs = ts;
    }
    if (badShape)    problems.push(`${name}: ${badShape} rows with a missing or non-numeric ${tsKey}/${valKey}`);
    if (nonPositive) problems.push(`${name}: ${nonPositive} rows with a non-positive ${valKey}`);
    if (outOfOrder)  problems.push(`${name}: ${outOfOrder} rows out of chronological order`);

    // Freshness. The whole point of the job is that the tail keeps moving;
    // a "successful" run that fetched nothing new should not pass silently.
    const lastTs = rows[rows.length - 1][tsKey];
    const ageDays = (Date.now() - lastTs) / DAY;
    if (ageDays > 5) {
        problems.push(`${name}: newest row is ${Math.round(ageDays)} days old (${new Date(lastTs).toISOString().slice(0, 10)})`);
    }

    // A sane series does not jump an order of magnitude between daily closes.
    // Catches a provider returning a different asset, or cents vs dollars.
    let maxJump = 0, jumpAt = null;
    for (let i = 1; i < rows.length; i++) {
        const a = rows[i - 1]?.[valKey], b = rows[i]?.[valKey];
        if (!(a > 0) || !(b > 0)) continue;
        const ratio = b > a ? b / a : a / b;
        if (ratio > maxJump) { maxJump = ratio; jumpAt = rows[i][tsKey]; }
    }
    if (maxJump > 4) {
        problems.push(`${name}: ${maxJump.toFixed(1)}x jump between consecutive rows near ${new Date(jumpAt).toISOString().slice(0, 10)}`);
    }

    console.log(`${name}: ${rows.length} rows, last ${new Date(lastTs).toISOString().slice(0, 10)}, `
              + `max consecutive jump ${maxJump.toFixed(2)}x — OK`);
}

check('btc.json',  read('btc.json'),  'ts', 'price', 5000);
check('mstr.json', read('mstr.json'), 'x',  'y',     4000);

if (problems.length) {
    console.error('\nData validation FAILED:');
    for (const p of problems) console.error('  - ' + p);
    process.exit(1);
}

console.log('\nAll data files valid.');
