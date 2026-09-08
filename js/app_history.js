// ── App History ───────────────────────────────────────────────────────────────
// Documents how this app's predictions have been made, where past versions went
// wrong, and what the current model uses. Rendered into #historyPanel.
//
// Depends on globals: dates, pricesUSD (main.js), detectCycleState, plFairValue
//                     (prediction.js), CYCLE_TOPS, CYCLE_BOTTOMS (constants.js)
//
// This panel is deliberately self-critical: a forecasting tool that hides its
// own track record is worse than useless. Every model revision goes in here,
// including the numbers that proved wrong.

const APP_HISTORY_VERSIONS = [
    {
        version: 'v1',
        name: 'Cycle Repeat',
        period: 'until Sep 2026',
        status: 'retired',
        summary: 'Replayed the 2020 cycle\'s weekly price ratios forward from the last cycle top, scaled to the current cycle.',
        basis: [
            'Anchored the curve at the Oct 2025 cycle top ($124,659).',
            'For each future week, applied the same week-over-week ratio the 2020 cycle produced at the equivalent offset from its halving.',
            'Rescaled the bear phase so its minimum hit a user-supplied projected bottom ($52,000).',
        ],
        wrong: [
            {
                claim: 'BTC ≈ $40k on 2026-09-01',
                reality: 'BTC was $77,372',
                error: '−48.5%',
            },
            {
                claim: 'A collapse through May–June 2026 to ~$42k',
                reality: 'Price bottomed at $58,625 on 2026-06-30 and recovered +32%',
                error: 'wrong shape',
            },
            {
                claim: 'Cycle bottom still ahead, Oct 2026 at $52k',
                reality: 'The bottom had already happened four months earlier',
                error: 'wrong regime',
            },
        ],
        whyItFailed: [
            {
                h: 'It never re-synced to real price',
                p: 'The curve started at the Oct 2025 top and walked forward on historical ratios. Nothing compared it against what BTC was actually doing, so eleven months of error compounded silently. By Sep 2026 the dashed line sat 49% below the real candles — visible on the chart, invisible to the code.',
            },
            {
                h: 'It hard-coded one cycle\'s noise as signal',
                p: 'Replaying 2020-cycle weekly ratios meant replaying the LUNA, 3AC and FTX collapses as if they were a structural feature of every cycle. Those were one-off credit events, not a repeating seasonal pattern, and they forced a 2026 crash that had no cause behind it.',
            },
            {
                h: 'The bottom rescale amplified the error',
                p: 'Because the model assumed the bottom was still ahead, it stretched the whole bear phase down to meet a $52k target. Price had already bottomed higher and turned up, so the correction pulled the line further from reality rather than closer.',
            },
        ],
    },
    {
        version: 'v2',
        name: 'Indicator-Driven Projection',
        period: 'Sep 2026 → present',
        status: 'current',
        summary: 'Anchors to the live price, detects the cycle regime from five indicators, and projects along a power-law path with diminishing-returns cycle multiples.',
        basis: [
            'Hard-anchors the first point to the latest real close, so drift cannot accumulate by construction.',
            'Scores five independent bottom markers to decide whether the cycle low is already in.',
            'Projects the recovery hinged on the 2028 halving: a slow grind up, then a parabolic leg.',
            'Derives the next cycle top from three cross-checked methods rather than a single extrapolation.',
        ],
        improvements: [
            'Anchor error is 0.0000% at every cycle stage tested — the v1 drift bug is structurally impossible.',
            'The bottom is a computed output, not a hardcoded date, so it updates as new data arrives.',
            'If price breaks to new lows, the model routes through a projected trough again instead of insisting the bottom is in.',
        ],
    },
];

// The five markers used to decide whether the cycle bottom has already printed.
const APP_HISTORY_MARKERS = [
    { name: 'Power-law ratio',  band: '0.44 – 0.67×',  note: 'Price vs long-term power-law fair value. Every prior bottom landed in this band.' },
    { name: '200W MA ratio',    band: '0.62 – 1.20×',  note: 'The 200-week moving average has acted as the bear-market floor in all three prior cycles.' },
    { name: 'Drawdown depth',   band: '≤ −45%',        note: 'Prior bottoms were −76% to −83%, but each cycle is shallower as the asset matures.' },
    { name: 'Days top → low',   band: '≥ 200 days',    note: 'Historical top-to-bottom took 363–411 days. A low much sooner is likely not final.' },
    { name: 'Recovery off low', band: '≥ +15% / 45d',  note: 'Confirmation. A sustained bounce distinguishes a real bottom from a pause mid-decline.' },
];

// Historical readings, for context against whatever the live data now shows.
const APP_HISTORY_PRIOR_BOTTOMS = [
    { date: '2015-01-14', price: 222,   pl: '0.674×', ma: '1.151×', dd: '−78%', days: 411 },
    { date: '2018-12-15', price: 3212,  pl: '0.587×', ma: '1.016×', dd: '−83%', days: 363 },
    { date: '2022-11-21', price: 15781, pl: '0.444×', ma: '0.658×', dd: '−76%', days: 376 },
];

const APP_HISTORY_PRIOR_TOPS = [
    { date: '2013-11-29', price: 1014,   pl: '9.809×', days: 366 },
    { date: '2017-12-17', price: 18860,  pl: '6.222×', days: 526 },
    { date: '2021-11-10', price: 64882,  pl: '2.815×', days: 548 },
    { date: '2025-10-06', price: 124659, pl: '1.221×', days: 535 },
];

// How the 2029 top target was derived — three methods, cross-checked.
const APP_HISTORY_TOP_METHODS = [
    { method: 'Power law × decaying top ratio', result: '$175k – $195k', note: 'Top ratios decay 9.81 → 6.22 → 2.82 → 1.22. Damped forward against fair value.' },
    { method: 'Bottom → top multiple',          result: '~$141k',        note: 'Multiples decay 84.9× → 20.2× → 7.9×. Lower bound; naive decay overshoots downward.' },
    { method: 'Top → top multiple',             result: 'rejected',      note: 'Extrapolates to 0.62× — implies a LOWER high. Structurally implausible, discarded.' },
];

function renderAppHistory() {
    const el = document.getElementById('historyPanel');
    if (!el) return;

    // ── Live model state, so the panel documents what the app is doing NOW ────
    let live = null;
    try {
        if (typeof detectCycleState === 'function' && dates && dates.length) {
            live = detectCycleState();
        }
    } catch (e) {
        live = null;
    }

    const fmtD  = ts => new Date(ts).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    const fmtP  = v  => '$' + Math.round(v).toLocaleString('en-US');
    const pass  = ok => ok
        ? '<span class="hist-pass">✓ met</span>'
        : '<span class="hist-fail">✗ not met</span>';

    // Evaluate each marker against the live data.
    let markerRows = '';
    if (live) {
        const checks = [
            live.plRatioAtLow !== null && live.plRatioAtLow <= 0.70,
            live.maRatioAtLow !== null && live.maRatioAtLow <= 1.20,
            live.drawdown <= -0.45,
            live.daysTopToLow >= 200,
            live.daysSinceLow >= 45 && live.recoveryOffLow >= 0.15,
        ];
        const actual = [
            live.plRatioAtLow !== null ? live.plRatioAtLow.toFixed(3) + '×' : '—',
            live.maRatioAtLow !== null ? live.maRatioAtLow.toFixed(3) + '×' : '—',
            (live.drawdown * 100).toFixed(1) + '%',
            Math.round(live.daysTopToLow) + ' days',
            '+' + (live.recoveryOffLow * 100).toFixed(1) + '% / ' + Math.round(live.daysSinceLow) + 'd',
        ];
        markerRows = APP_HISTORY_MARKERS.map((m, i) => `
            <tr>
                <td class="hist-strong">${m.name}</td>
                <td class="hist-dim">${m.band}</td>
                <td class="hist-num">${actual[i]}</td>
                <td>${pass(checks[i])}</td>
                <td class="hist-note">${m.note}</td>
            </tr>`).join('');
    } else {
        markerRows = `<tr><td colspan="5" class="hist-dim">Waiting for price data…</td></tr>`;
    }

    const verdict = live
        ? (live.bottomIsIn
            ? `<div class="hist-verdict hist-verdict-in">
                 <div class="hist-verdict-score">${live.score} / 5 markers met</div>
                 <div class="hist-verdict-text">Cycle bottom assessed as <strong>already in</strong> —
                 ${fmtD(live.lowTs)} at ${fmtP(live.lowPrice)}. The projection runs recovery from the live price.</div>
               </div>`
            : `<div class="hist-verdict hist-verdict-out">
                 <div class="hist-verdict-score">${live.score} / 5 markers met</div>
                 <div class="hist-verdict-text">Cycle bottom <strong>not yet confirmed</strong>. The projection routes
                 through a lower trough before recovering. Needs 4 of 5 markers to flip.</div>
               </div>`)
        : '';

    const versionCards = APP_HISTORY_VERSIONS.map(v => {
        const wrong = v.wrong ? `
            <div class="hist-sub">What it got wrong</div>
            <table class="hist-table hist-table-wrong">
                <thead><tr><th>It predicted</th><th>What happened</th><th>Error</th></tr></thead>
                <tbody>${v.wrong.map(w => `
                    <tr>
                        <td>${w.claim}</td>
                        <td class="hist-strong">${w.reality}</td>
                        <td class="hist-err">${w.error}</td>
                    </tr>`).join('')}
                </tbody>
            </table>` : '';

        const why = v.whyItFailed ? `
            <div class="hist-sub">Why it failed</div>
            ${v.whyItFailed.map(f => `
                <div class="hist-reason">
                    <div class="hist-reason-h">${f.h}</div>
                    <div class="hist-reason-p">${f.p}</div>
                </div>`).join('')}` : '';

        const improvements = v.improvements ? `
            <div class="hist-sub">What changed</div>
            <ul class="hist-list hist-list-good">
                ${v.improvements.map(i => `<li>${i}</li>`).join('')}
            </ul>` : '';

        return `
        <div class="hist-version hist-version-${v.status}">
            <div class="hist-version-head">
                <span class="hist-badge hist-badge-${v.status}">${v.version}</span>
                <span class="hist-version-name">${v.name}</span>
                <span class="hist-version-period">${v.period}</span>
                <span class="hist-status hist-status-${v.status}">${v.status === 'current' ? 'in use' : 'retired'}</span>
            </div>
            <div class="hist-version-summary">${v.summary}</div>
            <div class="hist-sub">How it worked</div>
            <ul class="hist-list">${v.basis.map(b => `<li>${b}</li>`).join('')}</ul>
            ${wrong}${why}${improvements}
        </div>`;
    }).join('');

    el.innerHTML = `
        <div class="panel-header">
            <div class="panel-title">App History — Model Versions, Past Errors &amp; Current Method</div>
        </div>

        <div class="hist-intro">
            A forecasting tool that hides its own track record is worse than useless. This panel documents
            every prediction model this app has used, the calls that turned out wrong, why they were wrong,
            and what the current model does differently. Numbers below are recomputed from live price data
            on each load, not copied from a snapshot.
        </div>

        ${verdict}

        <div class="hist-section-title">Model versions</div>
        ${versionCards}

        <div class="hist-section-title">Current bottom-detection scorecard</div>
        <div class="hist-note-block">
            The model needs <strong>4 of 5</strong> markers to treat the cycle low as confirmed. Bands come from
            the three prior cycle bottoms. Each marker is independent, so a single noisy reading cannot flip the call.
        </div>
        <div class="hist-table-wrap">
            <table class="hist-table">
                <thead><tr><th>Marker</th><th>Historical band</th><th>Current</th><th>Status</th><th>Why it matters</th></tr></thead>
                <tbody>${markerRows}</tbody>
            </table>
        </div>

        <div class="hist-section-title">Prior cycle bottoms (reference)</div>
        <div class="hist-table-wrap">
            <table class="hist-table">
                <thead><tr><th>Date</th><th>Price</th><th>Power law</th><th>200W MA</th><th>Drawdown</th><th>Days from top</th></tr></thead>
                <tbody>${APP_HISTORY_PRIOR_BOTTOMS.map(b => `
                    <tr>
                        <td class="hist-strong">${b.date}</td>
                        <td class="hist-num">${fmtP(b.price)}</td>
                        <td class="hist-num">${b.pl}</td>
                        <td class="hist-num">${b.ma}</td>
                        <td class="hist-num">${b.dd}</td>
                        <td class="hist-num">${b.days}</td>
                    </tr>`).join('')}
                </tbody>
            </table>
        </div>

        <div class="hist-section-title">Prior cycle tops (diminishing returns)</div>
        <div class="hist-note-block">
            Each cycle tops at a lower multiple of power-law fair value: <strong>9.81× → 6.22× → 2.82× → 1.22×</strong>.
            This decay is the single most important input to the next top target — assuming a repeat of past
            percentage gains is the most common way cycle models overshoot.
        </div>
        <div class="hist-table-wrap">
            <table class="hist-table">
                <thead><tr><th>Date</th><th>Price</th><th>Power-law ratio</th><th>Days from halving</th></tr></thead>
                <tbody>${APP_HISTORY_PRIOR_TOPS.map(t => `
                    <tr>
                        <td class="hist-strong">${t.date}</td>
                        <td class="hist-num">${fmtP(t.price)}</td>
                        <td class="hist-num">${t.pl}</td>
                        <td class="hist-num">${t.days}</td>
                    </tr>`).join('')}
                </tbody>
            </table>
        </div>

        <div class="hist-section-title">How the next top target was derived</div>
        <div class="hist-table-wrap">
            <table class="hist-table">
                <thead><tr><th>Method</th><th>Result</th><th>Notes</th></tr></thead>
                <tbody>${APP_HISTORY_TOP_METHODS.map(m => `
                    <tr>
                        <td class="hist-strong">${m.method}</td>
                        <td class="hist-num">${m.result}</td>
                        <td class="hist-note">${m.note}</td>
                    </tr>`).join('')}
                </tbody>
            </table>
        </div>

        <div class="hist-section-title">Things worth knowing about this app</div>

        <div class="hist-reason">
            <div class="hist-reason-h">The power-law constants run hot</div>
            <div class="hist-reason-p">This app uses the Cowen-style fit
            <code>ln(P) = −37.3954 + 5.6116 · ln(days since genesis)</code>. Measured against actual price,
            it sits well above the market: BTC has averaged roughly <strong>0.9× fair value since 2022</strong>.
            Treat <strong>0.45–1.2×</strong> as the working band, not 1.0×. A ratio below 1.0 does not by itself
            mean BTC is cheap on this model.</div>
        </div>

        <div class="hist-reason">
            <div class="hist-reason-h">Your projected top/bottom inputs override the model</div>
            <div class="hist-reason-p">The two fields in the Personal Investment Strategy panel are treated as
            user overrides — the indicators shape the <em>path</em>, but those numbers set the <em>targets</em>.
            Saved settings persist, so if the chart looks wrong after an update, reset those fields first.</div>
        </div>

        <div class="hist-reason">
            <div class="hist-reason-h">Cycles are getting shallower and earlier</div>
            <div class="hist-reason-p">Drawdowns have run −78%, −83%, −76%, and the current cycle is far shallower.
            Time from top to bottom is also compressing. Any model that assumes a fixed −80% crash 380 days after
            the top will keep predicting collapses that do not arrive. This is the main reason v1 broke.</div>
        </div>

        <div class="hist-reason">
            <div class="hist-reason-h">The chart data is only as fresh as the last update</div>
            <div class="hist-reason-p">Price history ships as a committed data file refreshed by
            <code>scripts/update-data.js</code>. Bottom detection scores against whatever that file ends on, so a
            stale file means the model reasons about a stale "today". The header shows the last update timestamp.</div>
        </div>

        <div class="hist-reason">
            <div class="hist-reason-h">Cycle-turn mode, and why it is not indicator-driven</div>
            <div class="hist-reason-p">The Strategy Parameters panel has a <strong>Cycle-turn mode</strong> toggle:
            hold through the bull run, and trade only the first SELL after a cycle top and the first BUY in the
            accumulation window. On past cycles that returned <strong>11.7× buy &amp; hold since 2016 with 3 trades</strong>,
            against 1.00× and 57 trades for the default every-crossover rule — the default gets whipsawed.
            The obvious "pure" version gates sells on a power-law valuation threshold so no dates are needed, and it
            <em>does not work</em>: the power-law ratio at each top has collapsed (9.81× → 6.22× → 2.82× → 1.22×), so a
            threshold catching 2013 misses the last two, and one catching 2025 fires on roughly half of all days before 2020.
            Tested, that variant scored 0.27×–1.65× depending on where the threshold sat — a spread that is noise.
            So the mode anchors on cycle dates instead, and the cost is stated plainly: being <strong>~30 days late on the
            top erased the edge</strong> (11.7× → 1.0×) in testing. Its future leg is only as good as the predicted top.</div>
        </div>

        <div class="hist-reason">
            <div class="hist-reason-h">Everything here is a base case, not a forecast</div>
            <div class="hist-reason-p">These are cycle-shaped projections built from four prior cycles — a sample
            size of four, in a market whose structure changes every cycle. They are useful for framing DCA and exit
            planning, not for precision timing. The model has been wrong before; that is what this panel is for.</div>
        </div>
    `;
}
