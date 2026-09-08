// ── Today card ────────────────────────────────────────────────────────────────
// One answer to the question most visits are actually for: what do I do today,
// and what is the next thing that changes it?
//
// Everything here is derived from state the app already computes — the traded
// signal, detectCycleState(), the Z-score risk tier and the predicted top — so
// this panel never disagrees with the panels below it.
//
// Depends on globals: dates, prices, pricesUSD, zArr, zSma, signals (main.js)
//                     detectCycleState (prediction.js), SI_PRED_TOP (constants.js)
//                     fmtPrice, fmtDate (formatting.js), cgEnabled (cycle_gate.js)

function renderTodayCard() {
    const el = document.getElementById('todayCard');
    if (!el || !dates || !dates.length || !signals.length) return;

    const DAY = 86400000;
    const last = signals.length - 1;
    const sig  = signals[last];
    const curZ = zArr[last];
    const curSma = zSma[last];

    // How long the current signal has been active.
    let since = last;
    while (since > 0 && signals[since - 1] === sig) since--;
    const daysInSignal = Math.round((dates[last] - dates[since]) / DAY);

    // Cycle regime, from the same detector the prediction line uses.
    let st = null;
    try { st = typeof detectCycleState === 'function' ? detectCycleState() : null; } catch (e) { st = null; }

    // Risk tier mirrors the thresholds used in the header stat row.
    const tier = curZ === null ? null
        : curZ < 0   ? { zone: 'Deep Value', color: '#00ff88' }
        : curZ < 1.5 ? { zone: 'Accumulate', color: '#00cc66' }
        : curZ < 3.0 ? { zone: 'Neutral',    color: '#f7931a' }
        : curZ < 5.0 ? { zone: 'Caution',    color: '#ff8800' }
        :              { zone: 'Danger',     color: '#ff4444' };

    const isBuy = sig === 'buy';
    const verdict = isBuy ? 'ACCUMULATE' : 'HOLD CASH';
    const vColor  = isBuy ? '#00cc66' : '#ff5555';

    // ── The single next decision point ────────────────────────────────────────
    // In cycle-turn mode the next action is explicitly tied to the cycle turn;
    // otherwise it is the next Z-score crossover, which has no date.
    const gated = typeof cgEnabled === 'function' && cgEnabled();
    let next;
    if (gated && isBuy) {
        const topTs = (typeof SI_PRED_TOP !== 'undefined') ? SI_PRED_TOP.ts : null;
        next = topTs
            ? `Hold through the bull run. Next action: the first SELL signal after the predicted top (${fmtDate(topTs)}).`
            : 'Hold through the bull run. Next action: the first SELL signal after the cycle top.';
    } else if (gated && !isBuy) {
        next = 'Wait for the accumulation window. Next action: the first BUY signal near the cycle bottom.';
    } else if (isBuy) {
        next = 'Next action: sell when the Z-score crosses back below its 200-day average.';
    } else {
        next = 'Next action: buy when the Z-score crosses back above its 200-day average.';
    }

    // ── Cycle context line ────────────────────────────────────────────────────
    let cycleLine = '';
    if (st) {
        if (st.bottomIsIn) {
            const pct = ((pricesUSD[pricesUSD.length - 1] / st.lowPrice - 1) * 100).toFixed(0);
            cycleLine = `Cycle low confirmed ${fmtDate(st.lowTs)} at ${fmtPrice(st.lowPrice * currencyRate)}`
                      + ` — price is +${pct}% off that low, ${Math.round(st.daysSinceLow)} days on.`;
        } else {
            cycleLine = `Cycle low not yet confirmed (${st.score}/5 markers).`
                      + ` Lowest so far ${fmtPrice(st.lowPrice * currencyRate)} on ${fmtDate(st.lowTs)}.`;
        }
    }

    el.innerHTML = `
        <div class="today-main">
            <div class="today-verdict" style="color:${vColor};border-color:${vColor}55;background:${vColor}14">
                ${verdict}
            </div>
            <div class="today-body">
                <div class="today-line">
                    Signal has been <strong style="color:${vColor}">${(sig || '—').toUpperCase()}</strong>
                    for ${daysInSignal} days${tier ? `, currently in the <strong style="color:${tier.color}">${tier.zone}</strong> zone` : ''}.
                </div>
                ${cycleLine ? `<div class="today-line today-dim">${cycleLine}</div>` : ''}
                <div class="today-next">${next}</div>
            </div>
        </div>
    `;
}
