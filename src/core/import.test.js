import assert from 'node:assert/strict';
import {test} from 'node:test';

import {describeExport, readExport, restoreChanges} from './import.js';

const meta = {name: 'Home', currency: 'INR', decimals: 2, created: '2026-01-01'};
const file = (extra = {}) => JSON.stringify({app: 'fingeist', format: 1, meta, records: {}, ...extra});
const repeat = {
    id: 'R1',
    entry: 'txn',
    template: {amount: '-5.00', account: 'a'},
    every: 'month',
    start: '2026-08-01',
    until: '',
    paused: false,
};

test('readExport refuses anything but a whole Fingeist export', () => {
    const cases = [
        ['', /not a Fingeist/],
        ['id,date', /not a Fingeist/],
        ['null', /not a Fingeist/],
        ['{"app":"other"}', /not a Fingeist/],
        [file({records: null}), /not a Fingeist/],
        [file({format: 2}), /newer version/],
        [file({records: {holding: []}}), /newer version/],
        [file({records: {txn: {}}}), /damaged/],
        [file({records: {txn: [null]}}), /damaged/],
        [file({records: {txn: [{amount: '1.00'}]}}), /damaged/],
        [file({records: {txn: [{id: 't1'}]}}), /damaged/],
        [file({meta: {...meta, currency: 'rupees!'}}), /currency code/],
        [file({meta: {...meta, decimals: '2'}}), /decimal places/],
    ];
    for (const [text, message] of cases) {
        assert.throws(() => readExport(text), message, text);
    }
    assert.deepEqual(readExport(file({exported: 'soon', records: {device: [{id: 'D', name: 'mac'}]}})), {meta, exported: '', records: []});
});

test('describeExport counts entries and what is not merged away', () => {
    const records = {
        txn: [
            {id: 't1', time: '2026-11-02T10:00:00+05:30'},
            {id: 't2', time: 'bad'},
        ],
        transfer: [{id: 'x1', time: '2026-10-01'}],
        account: [
            {id: 'a', name: 'A', mergedInto: ''},
            {id: 'b', name: 'B', mergedInto: 'a'},
        ],
        setting: [{id: 'project', name: 'Renamed'}],
    };
    assert.deepEqual(describeExport(readExport(file({exported: '2026-11-15', records}))), {
        name: 'Renamed',
        currency: 'INR',
        exported: '2026-11-15',
        entries: 3,
        from: '2026-10-01',
        to: '2026-11-02',
        accounts: 1,
        categories: 0,
    });
});

test('repeat dates missing from the file count as deleted, up to the day it was exported', () => {
    const records = {txn: [{id: 'R1.2026-08-01', time: '2026-08-01'}], recurring: [repeat, {id: 'bad', entry: 'x'}]};
    const deleted = (extra, today) =>
        restoreChanges(readExport(file({records, ...extra})), today)
            .filter((c) => c.op === 'delete')
            .map((c) => c.id);
    assert.deepEqual(deleted({exported: '2026-10-01'}, '2026-12-15'), ['R1.2026-09-01', 'R1.2026-10-01']);
    assert.deepEqual(deleted({}, '2026-11-15'), ['R1.2026-09-01', 'R1.2026-10-01', 'R1.2026-11-01'], 'an older export has no date');
    assert.deepEqual(deleted({exported: '2030-01-01'}, '2026-09-15'), ['R1.2026-09-01'], 'never past today');
});
