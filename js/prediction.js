// ── Prediction line ───────────────────────────────────────────────────────────
// Depends on globals: dates, pricesUSD (set in main.js after data load)
//
// Method: Indicator-driven cycle projection.
//
// Unlike the old "cycle repeat" approach (which replayed the 2020 cycle's weekly
// ratios from the last cycle top and drifted ~49% away from reality by Sep 2026),
// this model:
//   1. HARD-ANCHORS to the latest real price — the curve always starts exactly
//      where price actually is, so drift cannot accumulate.
//   2. DETECTS whether the cycle bottom is already in, from power-law ratio,
//      200W MA ratio, drawdown depth, time-from-top and recovery-off-low.
//   3. PROJECTS forward along a power-law-anchored path with diminishing-returns
//      cycle multiples, rather than replaying one historical cycle's noise.

// Cowen-style long-term power law: ln(P) = -37.3954 + 5.6116 * ln(days since genesis)
const PL_GENESIS_MS = new Date('2009-01-03').getTime();

function plFairValue(tsMs) {
    const days = (tsMs - PL_GENESIS_MS) / 86400000;
    if (days <= 0) return null;
    return Math.exp(-37.3954 + 5.6116 * Math.log(days));
}

// ── Cycle state detection ────────────────────────────────────────────────────
// Reads the real price series and decides where in the cycle we are.
// Returns { topTs, topPrice, lowTs, lowPrice, bottomIsIn, nowTs, nowPrice, ... }

function detectCycleState() {
    const DAY = 86400000;
    const halving2024 = new Date('2024-04-19').getTime();

    const nowTs    = dates[dates.length - 1];
    const nowPrice = pricesUSD[pricesUSD.length - 1];

    // Cycle top = highest close since the 2024 halving.
    let topIdx = -1;
    for (let i = 0; i < dates.length; i++) {
        if (dates[i] < halving2024) continue;
        if (topIdx === -1 || pricesUSD[i] > pricesUSD[topIdx]) topIdx = i;
    }
    if (topIdx === -1) topIdx = pricesUSD.length - 1;

    // Cycle low = lowest close after that top.
    let lowIdx = topIdx;
    for (let i = topIdx + 1; i < dates.length; i++) {
        if (pricesUSD[i] < pricesUSD[lowIdx]) lowIdx = i;
    }

    const topTs = dates[topIdx],  topPrice = pricesUSD[topIdx];
    const lowTs = dates[lowIdx],  lowPrice = pricesUSD[lowIdx];

    // 200W MA at the low (trailing 1400 daily closes).
    const WIN = 1400;
    let ma200wAtLow = null;
    if (lowIdx >= WIN) {
        let s = 0;
        for (let i = lowIdx - WIN; i < lowIdx; i++) s += pricesUSD[i];
        ma200wAtLow = s / WIN;
    }

    const plAtLow      = plFairValue(lowTs);
    const plRatioAtLow = plAtLow ? lowPrice / plAtLow : null;
    const maRatioAtLow = ma200wAtLow ? lowPrice / ma200wAtLow : null;
    const drawdown     = lowPrice / topPrice - 1;          // negative
    const daysTopToLow = (lowTs - topTs) / DAY;
    const daysSinceLow = (nowTs - lowTs) / DAY;
    const recoveryOffLow = nowPrice / lowPrice - 1;

    // ── Bottom-detection scorecard ────────────────────────────────────────────
    // Historical cycle bottoms (2015 / 2018 / 2022):
    //   power-law ratio  0.674 / 0.587 / 0.444   → band 0.42–0.70
    //   200W MA ratio    1.151 / 1.016 / 0.658   → band 0.62–1.20
    //   drawdown          -78% / -83% / -76%     → but each cycle is shallower
    //   days top→low       411 /  363 /  376
    let score = 0;
    if (plRatioAtLow !== null && plRatioAtLow <= 0.70) score++;
    if (maRatioAtLow !== null && maRatioAtLow <= 1.20) score++;
    if (drawdown <= -0.45)                             score++;
    if (daysTopToLow >= 200)                           score++;
    // Confirmation: a meaningful, sustained bounce off the low.
    if (daysSinceLow >= 45 && recoveryOffLow >= 0.15)  score++;

    // 4 of 5 markers → treat the bottom as in.
    const bottomIsIn = score >= 4 && nowPrice > lowPrice;

    return {
        nowTs, nowPrice, topTs, topPrice, lowTs, lowPrice,
        plRatioAtLow, maRatioAtLow, drawdown,
        daysTopToLow, daysSinceLow, recoveryOffLow,
        score, bottomIsIn,
    };
}

// ── Prediction line ──────────────────────────────────────────────────────────
// projectedTopUSD / projectedBottomUSD come from the UI inputs. They are treated
// as user overrides: when the indicator model disagrees strongly the model still
// respects the user's numbers as the target levels, but the *path* to them is
// derived from the indicators and always starts at today's real price.

function generatePredictionLine(projectedTopUSD = 191505, projectedBottomUSD = 58625) {
    const DAY  = 86400000;
    const STEP = 7 * DAY;
    const halving2028 = new Date('2028-04-18').getTime();

    if (!dates || !pricesUSD || dates.length === 0) return [];

    const st = detectCycleState();

    // Hard anchor: the curve starts at the latest real price, always.
    const tStart = st.nowTs;
    const pStart = st.nowPrice;

    // Next cycle top: ~453 days past the 2028 halving (matches the 2024 cycle's
    // 535d and the long-run 450–550d band, trending earlier each cycle).
    const tTop   = halving2028 + 453 * DAY;
    const tEnd   = tTop + 120 * DAY;

    // Post-top bear for the *next* cycle, so the line ends with a realistic roll-over.
    const pts = [];

    if (!st.bottomIsIn) {
        // ── Still descending: route through a projected bottom, then recover ──
        // Bottom timing: historical top→low is 363–411d; use 380d from the top,
        // but never earlier than 60 days from now.
        let tBottom = st.topTs + 380 * DAY;
        if (tBottom < tStart + 60 * DAY) tBottom = tStart + 60 * DAY;
        const pBottom = Math.min(projectedBottomUSD, pStart * 0.98);

        buildLeg(pts, tStart, pStart, tBottom, pBottom, STEP, 1.0);
        buildLeg(pts, tBottom, pBottom, tTop, projectedTopUSD, STEP, 0.62);
        buildLeg(pts, tTop, projectedTopUSD, tEnd, projectedTopUSD * 0.72, STEP, 1.0);
    } else {
        // ── Bottom is in: recovery path from today to the next cycle top ──────
        // Real post-bottom recoveries are not a straight ramp: price grinds up
        // through the pre-halving year, consolidates, then goes parabolic in the
        // 12-18 months after the halving. Model it as two legs hinged on the
        // halving, with a mid-cycle waypoint derived from the power law.
        //
        // Waypoint: at the 2028 halving, prior cycles sat near ~0.75x of the
        // power-law fair value (2020: 0.72x, 2024: 0.79x).
        const pHalving = Math.max(pStart * 1.05, plFairValue(halving2028) * 0.75);
        // Never project the halving waypoint above the cycle top itself.
        const pHalvingClamped = Math.min(pHalving, projectedTopUSD * 0.80);

        // Leg 1: today -> halving. Slow grind (curve > 1 = concave, eases off).
        buildLeg(pts, tStart, pStart, halving2028, pHalvingClamped, STEP, 1.35);
        // Leg 2: halving -> top. Parabolic blow-off (curve < 1 = accelerating).
        buildLeg(pts, halving2028, pHalvingClamped, tTop, projectedTopUSD, STEP, 0.70);
        // Leg 3: post-top roll-over.
        buildLeg(pts, tTop, projectedTopUSD, tEnd, projectedTopUSD * 0.72, STEP, 1.0);
    }

    return pts;
}

// Append a log-space leg from (t0,p0) to (t1,p1).
// `curve` < 1 front-loads slowly then accelerates (grind up into a blow-off);
// `curve` = 1 is a straight log ramp.
function buildLeg(pts, t0, p0, t1, p1, step, curve) {
    if (t1 <= t0) return;
    const lg0 = Math.log(p0), lg1 = Math.log(p1);
    // Seed the very first point, then always advance one step so legs never
    // emit a duplicate x at the hinge between them.
    if (!pts.length) pts.push({ x: t0, y: Math.round(p0) });
    const startT = t0 + step;

    for (let t = startT; t <= t1; t += step) {
        const prog = (t - t0) / (t1 - t0);
        const eased = Math.pow(Math.max(0, Math.min(1, prog)), curve);
        const v = Math.exp(lg0 + eased * (lg1 - lg0));
        pts.push({ x: t, y: Math.round(Math.max(1000, v)) });
    }
    // Guarantee the leg lands exactly on its endpoint (without duplicating it).
    const last = pts[pts.length - 1];
    if (last.x === t1)      last.y = Math.round(p1);
    else if (last.x < t1)   pts.push({ x: t1, y: Math.round(p1) });
}

// ── Predicted Z-score signals ────────────────────────────────────────────────
// Depends on globals: dates, pricesUSD (real history), predLineUSD (prediction.js)
//                     computeSignals (indicators.js)
// Returns array of { ts, signal: 'buy'|'sell' } for crossover events in future

function generatePredictedSignals(zWin, smaWin, entryBuf, exitBuf) {
    if (!predLineUSD || predLineUSD.length === 0) return [];

    const DAY = 86400000;
    const tNow = dates[dates.length - 1];

    // Build daily predicted price series starting right after real data
    const futurePts = [];
    let t = tNow + DAY;
    while (t <= predLineUSD[predLineUSD.length - 1].x) {
        futurePts.push({ x: t, y: siGetPredPriceUSD(t) });
        t += DAY;
    }

    // Stitch: enough real history for the rolling window + all predicted days
    const lookback = Math.max(zWin, smaWin) + 10;
    const realSlice = pricesUSD.slice(-lookback);
    const combined  = realSlice.concat(futurePts.map(p => p.y));
    const combDates = dates.slice(-lookback).concat(futurePts.map(p => p.x));

    const result   = computeSignals(combined, zWin, smaWin, entryBuf, exitBuf);
    // Cycle-turn mode must shape the PROJECTION too, not just the historical
    // backtest. Without this the forward plan still sells on every predicted
    // Z-crossover — including mid-bull-run exits years before the cycle top —
    // which is exactly what the mode exists to avoid. Gate the stitched series
    // (real tail + future) so the buy/sell state carries across the boundary.
    const sigArr = (typeof applyCycleGate === 'function' && typeof cgEnabled === 'function' && cgEnabled())
        ? applyCycleGate(result.signals, combDates)
        : result.signals;

    // Extract crossover events only in the future portion
    const futureStart = realSlice.length;
    const events = [];
    for (let i = futureStart; i < sigArr.length; i++) {
        if (sigArr[i] === null) continue;
        const prev = sigArr[i - 1];
        if (prev !== null && sigArr[i] !== prev) {
            events.push({ ts: combDates[i], signal: sigArr[i] });
        }
    }
    return events;
}

// ── SI prediction price interpolation ────────────────────────────────────────
// Depends on global: predLineUSD (set in main.js)

function siGetPredPriceUSD(tsMs) {
    // For dates within real historical data, interpolate from actual prices.
    // This ensures the DCA calculator uses real entry prices for past/present months.
    if (dates && pricesUSD && dates.length > 0 && tsMs <= dates[dates.length - 1]) {
        if (tsMs <= dates[0]) return pricesUSD[0];
        let lo = 0, hi = dates.length - 1;
        while (lo < hi - 1) {
            const mid = (lo + hi) >> 1;
            if (dates[mid] <= tsMs) lo = mid; else hi = mid;
        }
        const span = dates[hi] - dates[lo];
        const frac = span > 0 ? (tsMs - dates[lo]) / span : 0;
        return pricesUSD[lo] * Math.pow(pricesUSD[hi] / pricesUSD[lo], frac);
    }

    // For future dates, interpolate from the prediction line
    if (!predLineUSD || predLineUSD.length === 0) return null;
    if (tsMs >= predLineUSD[predLineUSD.length - 1].x) return predLineUSD[predLineUSD.length - 1].y;
    for (let i = 1; i < predLineUSD.length; i++) {
        if (predLineUSD[i].x >= tsMs) {
            const a = predLineUSD[i - 1], b = predLineUSD[i];
            const t = (tsMs - a.x) / (b.x - a.x);
            return Math.exp(Math.log(a.y) + t * (Math.log(b.y) - Math.log(a.y)));
        }
    }
    return predLineUSD[predLineUSD.length - 1].y;
}
