import assert from 'node:assert/strict';
import {test} from 'node:test';

import {onlyTab} from './lock.js';

/** One exclusive lock, like navigator.locks; close() releases it as closing a tab would. */
function fakeLocks() {
    let held = false;
    const waiting = [];
    const grant = (callback) => {
        held = true;
        callback({name: 'lock'});
    };
    return {
        request(_name, {ifAvailable = false}, callback) {
            if (!held) {
                grant(callback);
            } else if (ifAvailable) {
                callback(null);
            } else {
                waiting.push(callback);
            }
            return new Promise(() => {});
        },
        close() {
            held = false;
            const next = waiting.shift();
            if (next) {
                grant(next);
            }
        },
    };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

test('the first tab starts at once; a second waits until the first closes', async () => {
    const locks = fakeLocks();
    const events = [];
    const open = (name) => onlyTab(locks, () => events.push(`${name} waits`)).then(() => events.push(`${name} starts`));
    open('first');
    await tick();
    open('second');
    await tick();
    assert.deepEqual(events, ['first starts', 'second waits']);
    locks.close();
    await tick();
    assert.deepEqual(events, ['first starts', 'second waits', 'second starts']);
});

test('a failed request is reported, and a browser without locks starts anyway', async () => {
    const broken = {request: () => Promise.reject(new Error('denied'))};
    await assert.rejects(
        onlyTab(broken, () => {}),
        /denied/,
    );
    await onlyTab(undefined, () => assert.fail('nothing to wait for'));
});
