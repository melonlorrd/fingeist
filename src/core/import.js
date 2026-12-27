// Reads a JSON export back, to rebuild a project on an empty device. The whole file is checked before anything is saved.

import {projectMeta} from './fields.js';
import {parseRecurring} from './records.js';
import {occurrenceId, occurrences} from './recurring.js';
import {KINDS} from './state.js';
import {isDate} from './time.js';

const FORMAT = 1;

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * The project in an export. Throws a message for the form when it isn't one. exported is '' in files from older versions.
 * @returns {{meta: import('./types.js').Meta, exported: string,
 *   records: {kind: import('./types.js').Kind, id: string, fields: Record<string, any>}[]}}
 */
export function readExport(text) {
    let file;
    try {
        file = JSON.parse(text);
    } catch {
        throw new Error('That file is not a Fingeist JSON export');
    }
    if (file?.app !== 'fingeist' || !isObject(file.meta) || !isObject(file.records)) {
        throw new Error('That file is not a Fingeist JSON export');
    }
    if (file.format !== FORMAT || Object.keys(file.records).some((kind) => !KINDS.includes(kind))) {
        throw new Error('That export was made by a newer version of Fingeist. Update the app and try again.');
    }
    const records = KINDS.flatMap((kind) => {
        const list = file.records[kind] ?? [];
        if (!Array.isArray(list)) {
            throw new Error('That export is damaged, so nothing was restored');
        }
        return list.map((record) => {
            const {id, ...fields} = isObject(record) ? record : {};
            if (typeof id !== 'string' || id === '' || Object.keys(fields).length === 0) {
                throw new Error('That export is damaged, so nothing was restored');
            }
            return {kind: /** @type {import('./types.js').Kind} */ (kind), id, fields};
        });
    });
    return {
        meta: projectMeta({...file.meta, created: isDate(file.meta.created) ? file.meta.created : undefined}),
        exported: isDate(file.exported) ? file.exported : '',
        // The devices of the lost setup are not part of the new one.
        records: records.filter((r) => r.kind !== 'device'),
    };
}

/** What an export holds, to confirm before restoring it. */
export function describeExport({meta, exported, records}) {
    const of = (...kinds) => records.filter((r) => kinds.includes(r.kind));
    const dates = of('txn', 'transfer')
        .map((r) => String(r.fields.time).slice(0, 10))
        .filter(isDate)
        .sort();
    return {
        name: String(of('setting')[0]?.fields.name || meta.name),
        currency: meta.currency,
        exported,
        entries: of('txn', 'transfer').length,
        from: dates[0] ?? '',
        to: dates.at(-1) ?? '',
        accounts: of('account').filter((r) => !r.fields.mergedInto).length,
        categories: of('category').filter((r) => !r.fields.mergedInto).length,
    };
}

/**
 * The changes that rebuild an export's records. An export lists no deletions, so a repeat's date missing from it, up to
 * the day it was made, is written as deleted; otherwise the repeat would add that entry again.
 * @param {ReturnType<typeof readExport>} file
 * @param {string} today
 * @returns {import('./book.js').LocalChange[]}
 */
export function restoreChanges({meta, exported, records}, today) {
    const present = new Set(records.map((r) => `${r.kind}:${r.id}`));
    const until = exported && exported < today ? exported : today;
    const deleted = records
        .filter((r) => r.kind === 'recurring')
        .flatMap((r) => {
            let repeat;
            try {
                repeat = parseRecurring(r.id, r.fields, meta.decimals);
            } catch {
                // An unreadable repeat adds nothing; it is restored as it is and listed in the app.
                return [];
            }
            return occurrences(repeat, until).map((date) => ({kind: repeat.entry, id: occurrenceId(repeat.id, date)}));
        })
        .filter((e) => !present.has(`${e.kind}:${e.id}`));
    return [
        ...records.map((r) => ({...r, op: /** @type {const} */ ('put')})),
        ...deleted.map((e) => ({...e, op: /** @type {const} */ ('delete')})),
    ];
}
