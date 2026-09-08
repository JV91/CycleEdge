// ── Extra buys ────────────────────────────────────────────────────────────────
// Arbitrary one-off purchases added to the projected plan: any month, any
// amount, any asset, as many as you like.
//
// The existing "Opportunistic Entries" fields cover exactly two cases (one MSTR
// and one leveraged-BTC entry, each single-use), which cannot express "I also
// bought 3k in March and 5k in July". This list has no such limit.
//
// These are PLANNED buys layered onto the projection — they change the forecast.
// Trades you have actually executed belong in the Real Portfolio panel instead;
// that one records history, this one shapes the plan.
//
// Stored as JSON in a hidden input (#siExtraBuys) so the existing settings
// save/load path — localStorage and Supabase — picks it up with no schema change.

function _ebRead() {
    const el = document.getElementById('siExtraBuys');
    if (!el) return [];
    try {
        const v = JSON.parse(el.value || '[]');
        return Array.isArray(v) ? v : [];
    } catch (e) {
        return [];
    }
}

function _ebWrite(list) {
    const el = document.getElementById('siExtraBuys');
    if (!el) return;
    el.value = JSON.stringify(list);
    // Fire change so the settings layer persists it and the plan re-renders.
    el.dispatchEvent(new Event('change', { bubbles: true }));
}

// Public: the plan builder calls this. Returns [{ ts, amount, asset }]
// with ts snapped to the first of the month, matching the plan's month grid.
function getExtraBuys() {
    return _ebRead()
        .filter(b => b && b.month && Number(b.amount) > 0)
        .map(b => {
            const [y, m] = String(b.month).split('-').map(Number);
            if (!y || !m) return null;
            return {
                ts: new Date(y, m - 1, 1).getTime(),
                amount: Math.max(0, Number(b.amount) || 0),
                asset: b.asset === 'lev' || b.asset === 'mstr' ? b.asset : 'split',
            };
        })
        .filter(Boolean);
}

const EB_ASSET_LABEL = {
    split: 'By allocation %',
    lev:   'BTC Leveraged',
    mstr:  'MSTR',
};

function renderExtraBuys() {
    const wrap = document.getElementById('siExtraBuysList');
    if (!wrap) return;
    const list = _ebRead();

    if (!list.length) {
        wrap.innerHTML = '<div class="eb-empty">No extra buys. Add one to layer a one-off purchase onto the plan.</div>';
        return;
    }

    const sym = (typeof currencySymbol !== 'undefined' ? currencySymbol : '$');
    wrap.innerHTML = list.map((b, i) => `
        <div class="eb-row" data-i="${i}">
            <input type="month" class="eb-month" value="${b.month || ''}">
            <span class="eb-curr">${sym}</span>
            <input type="number" class="eb-amount" value="${b.amount || ''}" placeholder="0" step="500" min="0">
            <select class="eb-asset">
                ${Object.entries(EB_ASSET_LABEL).map(([v, l]) =>
                    `<option value="${v}"${(b.asset || 'split') === v ? ' selected' : ''}>${l}</option>`).join('')}
            </select>
            <button class="eb-del" title="Remove">×</button>
        </div>
    `).join('');

    wrap.querySelectorAll('.eb-row').forEach(row => {
        const i = +row.dataset.i;
        const commit = () => {
            const cur = _ebRead();
            if (!cur[i]) return;
            cur[i] = {
                month:  row.querySelector('.eb-month').value,
                amount: parseFloat(row.querySelector('.eb-amount').value) || 0,
                asset:  row.querySelector('.eb-asset').value,
            };
            _ebWrite(cur);
        };
        row.querySelector('.eb-month').addEventListener('change', commit);
        row.querySelector('.eb-amount').addEventListener('change', commit);
        row.querySelector('.eb-amount').addEventListener('input', commit);
        row.querySelector('.eb-asset').addEventListener('change', commit);
        row.querySelector('.eb-del').addEventListener('click', () => {
            const cur = _ebRead();
            cur.splice(i, 1);
            _ebWrite(cur);
            renderExtraBuys();
        });
    });
}

function initExtraBuys() {
    const addBtn = document.getElementById('siExtraBuyAdd');
    if (addBtn) {
        addBtn.addEventListener('click', () => {
            const list = _ebRead();
            // Default to the month after the last entry, else next month.
            let month;
            if (list.length && list[list.length - 1].month) {
                const [y, m] = list[list.length - 1].month.split('-').map(Number);
                const d = new Date(y, m, 1);
                month = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
            } else {
                const d = new Date();
                d.setMonth(d.getMonth() + 1);
                month = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
            }
            list.push({ month, amount: 0, asset: 'split' });
            _ebWrite(list);
            renderExtraBuys();
        });
    }
    renderExtraBuys();
}
