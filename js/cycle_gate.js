// ── Cycle-turn signal gate ────────────────────────────────────────────────────
// An alternative to trading every Z-score crossover: hold through bull-market
// noise and act only at cycle turns — sell on the first sell signal after a
// confirmed cycle top, buy on the first buy signal in the accumulation window.
//
// Depends on globals: dates, pricesUSD (main.js), CYCLE_TOPS, CYCLE_BOTTOMS,
//                     HALVINGS (constants.js)
//
// WHY THIS USES CYCLE ANCHORS RATHER THAN LIVE INDICATORS
// ------------------------------------------------------
// The obvious "pure" implementation gates sells on a power-law valuation
// threshold, so nothing needs to be known in advance. That does not work, and
// the reason is worth recording: the power-law ratio AT each cycle top has
// collapsed every cycle — 9.81x (2013), 6.22x (2017), 2.82x (2021), 1.22x
// (2025). Any fixed threshold that catches the 2013 top misses the last two;
// any threshold low enough to catch 2025 fires on roughly half of all days in
// 2013-2020. Backtested, that variant returned 0.27x-1.65x vs buy & hold
// depending on where the threshold sat — the spread is noise, not signal.
//
// So this gate anchors on the cycle calendar instead. That is an honest
// trade-off, not a hidden one: the exits are dated from an observed cycle top,
// and the app's own predicted top/bottom for the cycle ahead. Being ~30 days
// late on the top costs most of the edge (11.7x -> 1.0x vs B&H in testing), so
// the future leg of this mode is only as good as the prediction driving it.

const CG_DAY = 86400000;

// How long after a cycle top a SELL signal still counts as "the cycle exit".
const CG_BEAR_WINDOW_DAYS = 365;
// Accumulation window around a cycle bottom where a BUY signal counts.
const CG_ACCUM_PRE_DAYS  = 90;
const CG_ACCUM_POST_DAYS = 400;

// Cycle anchors, in ms. Uses real tops/bottoms from constants.js, including the
// predicted pair for the cycle ahead so the mode keeps working into the future.
function cgAnchors() {
    const tops = (typeof CYCLE_TOPS !== 'undefined' ? CYCLE_TOPS : []).map(t => t.x);
    const bots = (typeof CYCLE_BOTTOMS !== 'undefined' ? CYCLE_BOTTOMS : []).map(b => b.x);
    return { tops, bots };
}

function cgInBearWindow(ts, tops) {
    return tops.some(t => ts >= t && ts <= t + CG_BEAR_WINDOW_DAYS * CG_DAY);
}

function cgInAccumWindow(ts, bots) {
    return bots.some(b => ts >= b - CG_ACCUM_PRE_DAYS * CG_DAY
                       && ts <= b + CG_ACCUM_POST_DAYS * CG_DAY);
}

// Transform raw Z-score signals into cycle-turn signals.
//
// Rules:
//   - Start in whatever state the raw signals start in.
//   - A SELL crossover takes effect only inside a post-top bear window, and
//     only once per top (the FIRST sell signal of that bear market).
//   - A BUY crossover takes effect only inside an accumulation window, and only
//     once per bottom.
//   - Everything else is ignored: we hold through the bull run.
//
// Returns a new signals array; the input is not mutated.
function applyCycleGate(rawSignals, tsArray) {
    if (!rawSignals || !rawSignals.length) return rawSignals;
    const { tops, bots } = cgAnchors();
    const out = new Array(rawSignals.length).fill(null);

    let state = null;
    let soldFor = null;   // which top we have already exited for
    let boughtFor = null; // which bottom we have already entered for

    for (let i = 0; i < rawSignals.length; i++) {
        const raw = rawSignals[i];
        if (raw === null) { out[i] = null; continue; }
        if (state === null) { state = raw; out[i] = state; continue; }

        const ts = tsArray[i];
        const prev = rawSignals[i - 1];
        if (prev !== null && raw !== prev) {
            if (raw === 'sell' && state === 'buy' && cgInBearWindow(ts, tops)) {
                const top = tops.find(t => ts >= t && ts <= t + CG_BEAR_WINDOW_DAYS * CG_DAY);
                if (soldFor !== top) { state = 'sell'; soldFor = top; }
            } else if (raw === 'buy' && state === 'sell' && cgInAccumWindow(ts, bots)) {
                // Match the most recent bottom whose window we are inside.
                const bot = bots.filter(b => ts >= b - CG_ACCUM_PRE_DAYS * CG_DAY).pop();
                if (boughtFor !== bot) { state = 'buy'; boughtFor = bot; }
            }
        }
        out[i] = state;
    }
    return out;
}

// Is the cycle-turn mode currently switched on?
function cgEnabled() {
    const el = document.getElementById('cycleGateToggle');
    return !!(el && el.checked);
}
