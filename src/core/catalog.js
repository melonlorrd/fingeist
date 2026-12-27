// Categories, accounts and people, budgets, repeats and project settings.

import {accountFields, budgetFields, categoryFields, settingsFields} from './fields.js';
import {formatMoney} from './money.js';
import {PROJECT_SETTINGS} from './records.js';
import {dueEntries} from './recurring.js';
import {live, liveRecord} from './state.js';
import {addDays} from './time.js';
import {sameName} from './workspace.js';

/** Picker values starting with this name a new account or category to create, e.g. "new:Cash". */
export const NEW_PREFIX = 'new:';
// New categories cycle through hues that don't mean anything else in the app: no income green, expense orange,
// warning amber, danger red or accent blue, so a category's colour is never read as good or bad.
const PALETTE = ['#5866d1', '#2a9bb5', '#d1508a', '#9b6a43', '#7d8b3a', '#a24f9a'];

/** @param {import('./workspace.js').Workspace} ws */
function nextCategoryColor(ws) {
    return PALETTE[ws.view().project.categoryById.size % PALETTE.length];
}

/** @param {import('./workspace.js').Workspace} ws */
export async function createCategory(ws, name, color) {
    const fields = categoryFields({name, color: color || nextCategoryColor(ws)});
    if (sameName(ws.view().project.categories, fields.name)) {
        throw new Error(`There is already a category called "${fields.name}"`);
    }
    const id = ws.newId();
    await ws.put('category', id, {...fields, archived: false, mergedInto: ''});
    return id;
}

/** @param {import('./workspace.js').Workspace} ws */
export async function createAccount(ws, {name, opening = '', kind = 'own'}) {
    const fields = accountFields({name, opening, kind}, ws.decimals());
    if (sameName(ws.view().project.accounts, fields.name)) {
        throw new Error(`There is already an account called "${fields.name}"`);
    }
    const id = ws.newId();
    await ws.put('account', id, {...fields, archived: false, mergedInto: ''});
    return id;
}

/**
 * An account id from a picker: an existing id, or "new:Name" for one to create (or reuse, if the name exists).
 * @param {import('./workspace.js').Workspace} ws
 * @returns {Promise<string>}
 */
export async function accountRef(ws, value, kind = 'own') {
    const text = String(value ?? '');
    if (!text.startsWith(NEW_PREFIX)) {
        return text;
    }
    const name = text.slice(NEW_PREFIX.length).trim();
    return sameName(ws.view().project.accounts, name)?.id ?? createAccount(ws, {name, kind});
}

/**
 * A category id from a picker, like accountRef.
 * @param {import('./workspace.js').Workspace} ws
 * @returns {Promise<string>}
 */
export async function categoryRef(ws, value) {
    const text = String(value ?? '');
    if (!text.startsWith(NEW_PREFIX)) {
        return text;
    }
    const name = text.slice(NEW_PREFIX.length).trim();
    return sameName(ws.view().project.categories, name)?.id ?? createCategory(ws, name, '');
}

/** @param {import('./workspace.js').Workspace} ws */
export function catalogApi(ws) {
    function redirectLoops(kind, id, into) {
        const records = kind === 'category' ? ws.view().project.categoryById : ws.view().project.accountById;
        for (let current = into, step = 0; current && step < 64; current = records.get(current)?.mergedInto, step++) {
            if (current === id) {
                return true;
            }
        }
        return false;
    }

    async function merge(kind, id, into) {
        if (!into || id === into || redirectLoops(kind, id, into)) {
            throw new Error('Pick a different one to merge into');
        }
        await ws.put(kind, id, {mergedInto: into});
    }

    function referenced(accountId) {
        const b = ws.view();
        return (
            b.txns.some((t) => t.account === accountId || t.lines.some((l) => l.person === accountId)) ||
            b.transfers.some((x) => x.from === accountId || x.to === accountId)
        );
    }

    return {
        createCategory: (name, color) => createCategory(ws, name, color),
        nextCategoryColor: () => nextCategoryColor(ws),

        async updateCategory(id, {name, color}) {
            const fields = categoryFields({name, color});
            if (sameName(ws.view().project.categories, fields.name, id)) {
                throw new Error(`There is already a category called "${fields.name}"`);
            }
            await ws.putChanged('category', id, fields);
        },

        setCategoryArchived: (id, archived) => ws.put('category', id, {archived}),
        mergeCategory: (id, into) => merge('category', id, into),
        unmergeCategory: (id) => ws.put('category', id, {mergedInto: ''}),

        async deleteCategory(id) {
            await ws.remove('category', id);
            if (liveRecord(ws.book.winners, 'budget', id)) {
                await ws.remove('budget', id);
            }
        },

        /** Sets a category's monthly budget, replacing those of categories merged into it; empty text removes it. */
        async setBudget(categoryId, amount) {
            const fields = String(amount ?? '').trim() === '' ? null : budgetFields({amount}, ws.decimals());
            const current = ws.view().budgets.find((b) => b.category === categoryId);
            if (fields && current && fields.amount === formatMoney(current.amount, ws.decimals())) {
                return;
            }
            for (const {id} of live(ws.book.winners, 'budget')) {
                if (ws.resolveCategory(id) === categoryId && !(fields && id === categoryId)) {
                    await ws.remove('budget', id);
                }
            }
            if (fields) {
                await ws.putChanged('budget', categoryId, fields);
            }
        },

        createAccount: (input) => createAccount(ws, input),

        async updateAccount(id, {name, opening, kind}) {
            const fields = accountFields({name, opening, kind}, ws.decimals());
            if (sameName(ws.view().project.accounts, fields.name, id)) {
                throw new Error(`There is already an account called "${fields.name}"`);
            }
            await ws.putChanged('account', id, fields);
        },

        setAccountArchived: (id, archived) => ws.put('account', id, {archived}),
        mergeAccount: (id, into) => merge('account', id, into),
        unmergeAccount: (id) => ws.put('account', id, {mergedInto: ''}),

        async deleteAccount(id) {
            if (referenced(id)) {
                throw new Error('This account has entries. Merge it into another account instead.');
            }
            await ws.remove('account', id);
        },

        /** Pauses or resumes a repeat. Dates missed while paused are marked deleted, so no device adds them later. */
        async setRepeatPaused(id, paused) {
            const repeat = ws.view().recurring.find((r) => r.id === id);
            const missed = repeat?.paused && !paused ? dueEntries(ws.book.winners, [{...repeat, paused}], addDays(ws.today(), -1)) : [];
            await ws.putAll([
                ...missed.map((e) => ({kind: e.kind, id: e.id, op: /** @type {const} */ ('delete')})),
                {kind: 'recurring', id, op: 'put', fields: {paused}},
            ]);
            await ws.applyDue();
        },
        stopRepeat: (id) => ws.put('recurring', id, {until: ws.today()}),
        deleteRepeat: (id) => ws.remove('recurring', id),

        async saveSettings(input) {
            ws.requireProject();
            await ws.putChanged('setting', PROJECT_SETTINGS, settingsFields(input, ws.decimals()));
        },
    };
}
