// Adding, editing and deleting transactions and transfers from the entry form.

import {accountRef, categoryRef} from './catalog.js';
import {parseAmountInput, recurringFields, transferFields, txnFields} from './fields.js';
import {formatMoney} from './money.js';
import {occurrenceId} from './recurring.js';
import {liveRecord} from './state.js';
import {stamp} from './time.js';

/** @param {import('./workspace.js').Workspace} ws */
export function entriesApi(ws) {
    function timeOf(input) {
        if (input.originalTime && input.date === input.originalDate && input.clock === input.originalClock) {
            return input.originalTime;
        }
        return input.clock ? stamp(input.date, input.clock, ws.clock.offsetAt(input.date, input.clock)) : input.date;
    }

    function positiveAmount(text) {
        const amount = parseAmountInput(text, ws.decimals());
        if (amount <= 0n) {
            throw new Error('Enter an amount more than zero');
        }
        return amount;
    }

    // Your own share may be negative, for a discount; a person's share may not.
    function partAmount(part) {
        if (part.person) {
            return positiveAmount(part.amount);
        }
        const amount = parseAmountInput(part.amount, ws.decimals());
        if (amount === 0n) {
            throw new Error('Enter an amount for each part');
        }
        return amount;
    }

    // An itemised entry's amount is the sum of its lines.
    function billTotal(splits) {
        const total = splits.reduce((sum, part) => sum + part.amount, 0n);
        if (total <= 0n) {
            throw new Error('The items must add up to more than zero');
        }
        return total;
    }

    // The form shows merged accounts and categories as what they were merged into. One left as shown keeps the id it is
    // stored with, so undoing the merge still restores the entry.
    const keepAccount = (id, stored) => (stored && id === ws.resolveAccount(stored) ? stored : id);
    const keepCategory = (id, stored) => (stored && id === ws.resolveCategory(stored) ? stored : id);

    // Items can be added and removed in the form, so each is matched to a stored one by where it points and its name.
    function keepParts(splits, stored) {
        const unused = stored.splits?.length > 0 ? [...stored.splits] : [{category: stored.category, person: '', note: ''}];
        return splits.map((part) => {
            const same = (old) =>
                part.person
                    ? old.person && part.person === ws.resolveAccount(old.person)
                    : !old.person && part.category === ws.resolveCategory(old.category);
            const match = unused.find((old) => same(old) && (old.note ?? '') === part.note.trim()) ?? unused.find(same);
            if (!match) {
                return part;
            }
            unused.splice(unused.indexOf(match), 1);
            return {...part, category: keepCategory(part.category, match.category), person: keepAccount(part.person, match.person)};
        });
    }

    /**
     * Fields from the form; stored is the entry being edited, if any.
     * @param {any} input
     * @param {{kind: 'txn' | 'transfer', fields: Record<string, any>} | null} stored
     * @returns {Promise<{kind: 'txn' | 'transfer', fields: Record<string, any>}>}
     */
    async function entryFields(input, stored) {
        const time = timeOf(input);
        const kind = input.type === 'transfer' ? 'transfer' : 'txn';
        const old = stored?.kind === kind ? stored.fields : {};
        if (input.type === 'transfer') {
            const amount = positiveAmount(input.amount);
            const from = await accountRef(ws, input.from);
            const to = await accountRef(ws, input.to);
            const kept = {from: keepAccount(from, old.from), to: keepAccount(to, old.to)};
            // Both sides may already be one account after a merge, but an edit can't make them so.
            const untouched = from === ws.resolveAccount(old.from) && to === ws.resolveAccount(old.to);
            const sides = from !== to || untouched ? kept : {from, to};
            return {kind, fields: transferFields({time, amount, ...sides, note: input.note}, ws.decimals())};
        }
        const typed = [];
        for (const part of input.splits ?? []) {
            typed.push({
                category: part.person ? '' : await categoryRef(ws, part.category),
                person: part.person ? await accountRef(ws, part.person, 'person') : '',
                amount: partAmount(part),
                intent: part.person || input.type !== 'expense' ? '' : (part.intent ?? ''),
                note: part.note ?? '',
            });
        }
        const splits = stored ? keepParts(typed, old) : typed;
        const amount = splits.length > 0 ? billTotal(splits) : positiveAmount(input.amount);
        // One unnamed item for yourself is an ordinary entry, so most entries keep the simplest record.
        const plain = splits.length === 1 && !splits[0].person && !splits[0].note.trim();
        const fields = txnFields(
            {
                time,
                splits: plain ? [] : splits,
                amount: input.type === 'expense' ? -amount : amount,
                refund: input.type === 'refund',
                account: keepAccount(await accountRef(ws, input.account), old.account),
                category: plain
                    ? splits[0].category
                    : splits.length > 0
                      ? ''
                      : keepCategory(await categoryRef(ws, input.category), old.category),
                merchant: input.merchant,
                note: input.note,
                tags: input.tags,
                intent: plain ? splits[0].intent : input.intent,
            },
            ws.decimals(),
        );
        return {kind, fields};
    }

    /** @returns {{kind: 'txn' | 'transfer', fields: Record<string, any>}} */
    function findEntry(id) {
        for (const kind of /** @type {const} */ (['txn', 'transfer'])) {
            const fields = liveRecord(ws.book.winners, kind, id);
            if (fields) {
                return {kind, fields};
            }
        }
        throw new Error('That entry no longer exists');
    }

    return {
        /** Form fields of an entry: amounts as positive text, ids for accounts and categories. */
        getEntry(id) {
            const {kind, fields: f} = findEntry(id);
            const dated = {
                id,
                time: f.time,
                date: f.time.slice(0, 10),
                clock: f.time.length > 10 ? f.time.slice(11, 16) : '',
                amount: f.amount.replace(/^-/, ''),
                note: f.note ?? '',
            };
            if (kind === 'transfer') {
                return {...dated, type: 'transfer', from: ws.resolveAccount(f.from), to: ws.resolveAccount(f.to)};
            }
            return {
                ...dated,
                type: f.amount.startsWith('-') ? 'expense' : f.refund ? 'refund' : 'income',
                account: ws.resolveAccount(f.account),
                category: ws.resolveCategory(f.category ?? ''),
                merchant: f.merchant ?? '',
                tags: (f.tags ?? []).join(';'),
                intent: f.intent ?? '',
                splits: (f.splits ?? []).map((s) => ({
                    category: ws.resolveCategory(s.category ?? ''),
                    person: s.person ? ws.resolveAccount(s.person) : '',
                    amount: s.amount,
                    intent: s.intent ?? '',
                    note: s.note ?? '',
                })),
            };
        },

        /** Adds or updates an entry from the form; repeat ({every, until}) makes a new entry repeat. Throws a message for the form. */
        async saveEntry(input) {
            ws.requireProject();
            const existing = input.id ? findEntry(input.id) : null;
            const {kind, fields} = await entryFields(input, existing);
            if (existing) {
                if (existing.kind === kind) {
                    await ws.putChanged(kind, input.id, fields);
                } else {
                    await ws.remove(existing.kind, input.id);
                    await ws.put(kind, ws.newId(), fields);
                }
                // Saving an entry settles whatever another device did to it, so its notes go.
                await ws.book.dismissConflicts(existing.kind, input.id);
            } else if (input.repeat?.every) {
                const repeatId = ws.newId();
                const date = fields.time.slice(0, 10);
                if (input.repeat.until && input.repeat.until < date) {
                    throw new Error("The repeat's end date is before the entry's date");
                }
                const {time, ...template} = fields;
                const repeat = {entry: kind, template, every: input.repeat.every, start: date, until: input.repeat.until ?? ''};
                await ws.put('recurring', repeatId, recurringFields(repeat, ws.decimals()));
                await ws.put(kind, occurrenceId(repeatId, date), {...fields, time, recurring: repeatId});
                await ws.applyDue();
            } else {
                await ws.put(kind, ws.newId(), fields);
            }
            if (kind === 'txn') {
                await ws.remember({lastAccount: fields.account});
            }
        },

        /** Deletes an entry and returns what undo needs. */
        async deleteEntry(id) {
            const {kind, fields} = findEntry(id);
            await ws.remove(kind, id);
            await ws.book.dismissConflicts(kind, id);
            return {kind, id, fields};
        },

        undoDelete: ({kind, id, fields}) => ws.put(kind, id, fields),

        /** Sets the category of many transactions; ones with several items are skipped. Returns how many changed and skipped. */
        async setCategory(ids, category) {
            const target = await categoryRef(ws, category);
            let changed = 0;
            let skipped = 0;
            for (const id of ids) {
                const fields = liveRecord(ws.book.winners, 'txn', id);
                const parts = fields?.splits ?? [];
                const oneItem = parts.length === 1 && !parts[0].person;
                if (!fields || (parts.length > 0 && !oneItem)) {
                    skipped++;
                } else if (oneItem) {
                    if (parts[0].category !== target) {
                        await ws.putChanged('txn', id, {splits: [{...parts[0], category: target}]});
                        changed++;
                    }
                } else if (fields.category !== target) {
                    await ws.put('txn', id, {category: target});
                    changed++;
                }
            }
            return {changed, skipped};
        },

        /** The running total of an itemised bill as typed, e.g. "814.00", or '' while a line can't be read. */
        itemsTotal(amounts) {
            try {
                return formatMoney(
                    amounts.reduce((sum, text) => sum + parseAmountInput(text, ws.decimals()), 0n),
                    ws.decimals(),
                );
            } catch {
                return '';
            }
        },

        /** Merchants used before, most used first, with the category and account of their latest use. */
        merchantSuggestions() {
            /** @type {Map<string, {merchant: string, category: string, account: string, count: number}>} */
            const latest = new Map();
            for (const t of [...ws.view().txns].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))) {
                const key = t.merchant.trim().toLowerCase();
                if (key) {
                    latest.set(key, {
                        merchant: t.merchant.trim(),
                        category: t.splits.length ? '' : t.category,
                        account: t.account,
                        count: (latest.get(key)?.count ?? 0) + 1,
                    });
                }
            }
            return [...latest.values()].sort((a, b) => b.count - a.count || a.merchant.localeCompare(b.merchant));
        },
    };
}
