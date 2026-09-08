// tests/prediction.test.js
// Loads the real js/prediction.js via vm and tests its exported functions.

import { makeContext, load } from './helpers.js';

// The indicator-driven model HARD-ANCHORS the prediction to the latest real
// price and decides, from indicators, whether the cycle bottom is already in.

const DAY  = 86400000;
const WEEK = 7 * DAY;

// Build a daily series from {date, price} waypoints, log-interpolated.
function buildSeries(waypoints) {
    const testDates = [], testPrices = [];
    for (let i = 0; i < waypoints.length - 1; i++) {
        const t0 = new Date(waypoints[i].date).getTime();
        const t1 = new Date(waypoints[i + 1].date).getTime();
        const p0 = waypoints[i].price, p1 = waypoints[i + 1].price;
        for (let t = t0; t < t1; t += DAY) {
            const f = (t - t0) / (t1 - t0);
            testDates.push(t);
            testPrices.push(Math.round(Math.exp(Math.log(p0) + f * (Math.log(p1) - Math.log(p0)))));
        }
    }
    const last = waypoints[waypoints.length - 1];
    testDates.push(new Date(last.date).getTime());
    testPrices.push(last.price);
    return { testDates, testPrices };
}

// Long ramp from 2018 so the 1400-day 200W MA window is populated.
const PREAMBLE = [
    { date: '2018-01-01', price: 14000 },
    { date: '2020-05-11', price: 8600 },
    { date: '2021-11-10', price: 69000 },
    { date: '2022-11-21', price: 15500 },
    { date: '2024-04-19', price: 64000 },
];

// Case A - bottom IS in: deep decline to a low, then a sustained recovery.
const BOTTOM_IN = buildSeries([
    ...PREAMBLE,
    { date: '2025-10-06', price: 124659 },
    { date: '2026-06-30', price: 58625 },
    { date: '2026-09-01', price: 77372 },
]);

// Case B - bottom NOT in: still falling, only weeks past the top.
const STILL_FALLING = buildSeries([
    ...PREAMBLE,
    { date: '2025-10-06', price: 124659 },
    { date: '2026-01-15', price: 95605 },
]);

function makeCtx(series = BOTTOM_IN) {
    return load(makeContext({
        dates: series.testDates,
        pricesUSD: series.testPrices,
        predLineUSD: null,
    }), 'prediction.js');
}

const PROJ_TOP    = 191505;
const PROJ_BOTTOM = 52000;

// ── detectCycleState tests ────────────────────────────────────────────────────

describe('detectCycleState', () => {
    it('identifies the cycle top as the post-halving high', () => {
        const st = makeCtx().detectCycleState();
        expect(new Date(st.topTs).toISOString().slice(0, 10)).toBe('2025-10-06');
        expect(st.topPrice).toBeCloseTo(124659, -2);
    });

    it('identifies the low after the top', () => {
        const st = makeCtx().detectCycleState();
        expect(new Date(st.lowTs).toISOString().slice(0, 10)).toBe('2026-06-30');
        expect(st.lowPrice).toBeCloseTo(58625, -2);
    });

    it('flags bottomIsIn when the indicators confirm it', () => {
        const st = makeCtx(BOTTOM_IN).detectCycleState();
        expect(st.bottomIsIn).toBe(true);
        expect(st.score).toBeGreaterThanOrEqual(4);
    });

    it('does NOT flag bottomIsIn weeks after the top while still falling', () => {
        const st = makeCtx(STILL_FALLING).detectCycleState();
        expect(st.bottomIsIn).toBe(false);
    });

    it('computes a negative drawdown from top to low', () => {
        const st = makeCtx().detectCycleState();
        expect(st.drawdown).toBeLessThan(0);
    });
});

// ── generatePredictionLine tests ──────────────────────────────────────────────

describe('generatePredictionLine', () => {
    let pts;
    beforeEach(() => {
        pts = makeCtx().generatePredictionLine(PROJ_TOP, PROJ_BOTTOM);
    });

    it('HARD-ANCHORS the first point to the latest real price', () => {
        const prices = BOTTOM_IN.testPrices;
        expect(pts[0].y).toBe(prices[prices.length - 1]);
    });

    it('starts at the latest real date, not at the cycle top', () => {
        const d = BOTTOM_IN.testDates;
        expect(pts[0].x).toBe(d[d.length - 1]);
    });

    it('never drifts from real price at the anchor', () => {
        const prices = BOTTOM_IN.testPrices;
        const err = Math.abs(pts[0].y / prices[prices.length - 1] - 1);
        expect(err).toBeLessThan(1e-9);
    });

    it('produces weekly points (spacing = 7 days)', () => {
        for (let i = 1; i < Math.min(pts.length, 10); i++) {
            expect(pts[i].x - pts[i - 1].x).toBe(WEEK);
        }
    });

    it('has strictly increasing x values (no duplicate hinge points)', () => {
        for (let i = 1; i < pts.length; i++) {
            expect(pts[i].x).toBeGreaterThan(pts[i - 1].x);
        }
    });

    it('extends well past the 2028 halving', () => {
        expect(pts[pts.length - 1].x).toBeGreaterThan(new Date('2028-04-18').getTime());
    });

    it('all price values are positive integers', () => {
        for (const p of pts) {
            expect(Number.isInteger(p.y)).toBe(true);
            expect(p.y).toBeGreaterThan(0);
        }
    });

    it('has no NaN in any point', () => {
        for (const p of pts) {
            expect(isNaN(p.y)).toBe(false);
            expect(isNaN(p.x)).toBe(false);
        }
    });

    it('peaks at approximately the projected top', () => {
        const peak = Math.max(...pts.map(p => p.y));
        expect(peak).toBeCloseTo(PROJ_TOP, -3);
    });

    it('places the peak in 2029', () => {
        const peak = pts.reduce((a, b) => (b.y > a.y ? b : a));
        expect(new Date(peak.x).getFullYear()).toBe(2029);
    });

    it('rolls over after the top rather than ending at the peak', () => {
        const peak = pts.reduce((a, b) => (b.y > a.y ? b : a));
        expect(pts[pts.length - 1].y).toBeLessThan(peak.y);
    });

    it('when the bottom is in, never dips below the anchor price', () => {
        const minY = Math.min(...pts.map(p => p.y));
        expect(minY).toBeGreaterThanOrEqual(pts[0].y * 0.999);
    });

    it('when the bottom is NOT in, routes through a projected trough', () => {
        const p2 = makeCtx(STILL_FALLING).generatePredictionLine(PROJ_TOP, PROJ_BOTTOM);
        const minY = Math.min(...p2.map(p => p.y));
        expect(minY).toBeLessThan(p2[0].y);
        expect(minY).toBeCloseTo(PROJ_BOTTOM, -3);
    });

    it('a different projected top changes the peak', () => {
        const ctx = makeCtx();
        const a = ctx.generatePredictionLine(150000, PROJ_BOTTOM);
        const b = ctx.generatePredictionLine(250000, PROJ_BOTTOM);
        expect(Math.max(...b.map(p => p.y))).toBeGreaterThan(Math.max(...a.map(p => p.y)));
    });

    it('returns an empty array when there is no price data', () => {
        const ctx = load(makeContext({ dates: [], pricesUSD: [], predLineUSD: null }), 'prediction.js');
        expect(ctx.generatePredictionLine(PROJ_TOP, PROJ_BOTTOM)).toEqual([]);
    });

    it('returns at least 50 data points', () => {
        expect(pts.length).toBeGreaterThan(50);
    });
});

// ── siGetPredPriceUSD tests ───────────────────────────────────────────────────

describe('siGetPredPriceUSD', () => {
    const t0 = new Date('2026-01-01').getTime();
    const t1 = new Date('2027-01-01').getTime();
    const predLine = [
        { x: t0, y: 80000 },
        { x: t1, y: 40000 },
    ];

    function makeCtxWithPred() {
        return load(makeContext({
            predLineUSD: predLine,
            dates: [t0],
            pricesUSD: [80000],
        }), 'prediction.js');
    }

    it('returns null when predLineUSD is null and there is no real history', () => {
        // With real history present, siGetPredPriceUSD falls back to it by design;
        // null is only returned when there is nothing to interpolate from at all.
        const c = load(makeContext({ predLineUSD: null, dates: [], pricesUSD: [] }), 'prediction.js');
        expect(c.siGetPredPriceUSD(t0)).toBeNull();
    });

    it('clamps to first point when ts is before range', () => {
        const c = makeCtxWithPred();
        expect(c.siGetPredPriceUSD(t0 - 1000)).toBe(80000);
    });

    it('clamps to last point when ts is after range', () => {
        const c = makeCtxWithPred();
        expect(c.siGetPredPriceUSD(t1 + 1000)).toBe(40000);
    });

    it('returns exact start value at t0', () => {
        const c = makeCtxWithPred();
        expect(c.siGetPredPriceUSD(t0)).toBe(80000);
    });

    it('interpolates on log scale between two points', () => {
        const c = makeCtxWithPred();
        const tMid = (t0 + t1) / 2;
        const expected = Math.exp((Math.log(80000) + Math.log(40000)) / 2);
        expect(c.siGetPredPriceUSD(tMid)).toBeCloseTo(expected, 0);
    });
});
