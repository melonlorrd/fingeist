// Renders every screen and dialog in a fake DOM, with no data and with a full book, and checks that
// nothing throws and no "null", "undefined", "NaN" or "[object Object]" ever reaches the page.

import assert from 'node:assert/strict';
import {after, before, test} from 'node:test';

import {Window} from 'happy-dom';

import {createApp} from '../core/app.js';
import {memoryRemote, memoryStore} from '../core/testing.js';

const BAD_TEXT = /\b(null|undefined|NaN)\b|\[object Object\]/;
const GLOBALS = [
    'window',
    'document',
    'navigator',
    'location',
    'HTMLElement',
    'HTMLInputElement',
    'HTMLDialogElement',
    'Element',
    'Node',
    'FormData',
    'Event',
    'KeyboardEvent',
    'MouseEvent',
    'getComputedStyle',
    'matchMedia',
    'ResizeObserver',
    'MutationObserver',
    'requestAnimationFrame',
];
const saved = {};
let page;

before(() => {
    // The smoke test checks what renders, not motion, so it runs as if the OS asked for reduced motion.
    page = new Window({url: 'http://localhost/', width: 390, height: 844, settings: {device: {prefersReducedMotion: 'reduce'}}});
    for (const name of GLOBALS) {
        saved[name] = Object.getOwnPropertyDescriptor(globalThis, name);
        Object.defineProperty(globalThis, name, {value: name === 'window' ? page : page[name], configurable: true, writable: true});
    }
    // Browsers print a null child as the text "null"; happy-dom drops it, so catch it where it's passed.
    for (const method of ['append', 'prepend', 'replaceChildren', 'before', 'after']) {
        for (const proto of [page.Element.prototype, page.DocumentFragment.prototype]) {
            const real = proto[method];
            proto[method] = function (...nodes) {
                const bad = nodes.findIndex((node) => node === null || node === undefined);
                if (bad !== -1) {
                    throw new Error(`${method}() got ${nodes[bad]} as argument ${bad + 1}; a browser would show it as text`);
                }
                return real.apply(this, nodes);
            };
        }
    }
    // Timers the shell starts (sync every few minutes, notices) must not keep the test process alive.
    for (const name of ['setTimeout', 'setInterval']) {
        const real = globalThis[name];
        saved[name] = Object.getOwnPropertyDescriptor(globalThis, name);
        globalThis[name] = (fn, ms) => {
            const timer = real(fn, ms);
            timer.unref?.();
            return timer;
        };
    }
});

after(async () => {
    for (const [name, descriptor] of Object.entries(saved)) {
        if (descriptor) {
            Object.defineProperty(globalThis, name, descriptor);
        } else {
            delete globalThis[name];
        }
    }
    await page.happyDOM.abort();
    page.close();
});

const clock = {
    now: () => ({ms: Date.UTC(2026, 10, 15, 4), date: '2026-11-15', clock: '09:30', offset: '+05:30'}),
    offsetAt: () => '+05:30',
};

const settle = async () => {
    for (let i = 0; i < 5; i++) {
        await new Promise((resolve) => setImmediate(resolve));
    }
};

function assertClean(where) {
    const error = [...document.querySelectorAll('.notice.error')].find((n) => !n.hasAttribute('hidden'));
    // Comparing the node itself would make a failure print the whole fake page, which takes gigabytes.
    assert.ok(!error, `${where} shows an error: ${error?.textContent}`);
    const text = document.body.textContent ?? '';
    const match = BAD_TEXT.exec(text);
    assert.equal(
        match,
        null,
        `${where} shows "${match?.[0]}" in: …${text.slice(Math.max(0, (match?.index ?? 0) - 60), (match?.index ?? 0) + 40)}…`,
    );
}

function buttons(text, root = document) {
    return [...root.querySelectorAll('button')].filter((b) => b.textContent?.trim() === text);
}

async function click(text, root = document) {
    const [button] = buttons(text, root);
    assert.ok(button, `no button "${text}"`);
    button.click();
    await settle();
}

const dialog = () => /** @type {HTMLDialogElement} */ (document.getElementById('dialog'));

async function closeDialog() {
    dialog().close();
    await settle();
}

async function start(app) {
    document.body.innerHTML = '<div id="app"></div><dialog id="dialog"></dialog>';
    const {startShell} = await import('./shell.js');
    startShell(app);
    await settle();
}

async function visitEverything(label) {
    for (const tab of ['Dashboard', 'Ledger', 'Accounts', 'Categories', 'Settings']) {
        await click(tab, document.querySelector('nav') ?? document);
        assertClean(`${label}: ${tab}`);
    }
    await click('Ledger', document.querySelector('nav') ?? document);
    await click('Entry');
    assertClean(`${label}: add dialog`);
    for (const type of ['Income', 'Refund', 'Transfer', 'Expense']) {
        await click(type, dialog());
        assertClean(`${label}: add dialog as ${type}`);
    }
    const itemAmounts = () => /** @type {HTMLInputElement[]} */ ([...dialog().querySelectorAll('input[aria-label="Item amount"]')]);
    assert.equal(itemAmounts().length, 1, 'a new entry starts with one item');
    assert.ok(
        buttons('Remove', dialog()).every((b) => b.hidden),
        'the only item cannot be removed',
    );
    const main = /** @type {HTMLInputElement} */ (dialog().querySelector('input[name="amount"]'));
    assert.equal(main.readOnly, false, 'with one item the main amount is typed in');
    main.value = '120+45';
    main.dispatchEvent(new Event('input'));
    assert.equal(itemAmounts()[0].value, '120+45', 'the main amount is the only item');
    await click('Item', dialog());
    itemAmounts()[0].value = '720';
    itemAmounts()[1].value = '-40';
    itemAmounts()[1].dispatchEvent(new Event('input'));
    const total = /** @type {HTMLInputElement} */ (dialog().querySelector('input[name="amount"]'));
    assert.deepEqual([total.value, total.readOnly], ['680.00', true]);
    await click('Share with a person', dialog());
    await click('New category', dialog());
    assertClean(`${label}: split editor`);
    await closeDialog();
}

test('the setup screen', async () => {
    const app = await createApp({store: memoryStore(), crypto: globalThis.crypto, clock, makeRemote: () => memoryRemote()});
    await start(app);
    assert.match(document.body.textContent ?? '', /Start a new project/);
    assertClean('setup');
});

test('every screen and dialog with an empty project', async () => {
    const app = await createApp({store: memoryStore(), crypto: globalThis.crypto, clock, makeRemote: () => memoryRemote()});
    await app.createProject({name: 'Home', currency: 'INR', decimals: 2});
    await start(app);
    await visitEverything('empty');
});

test('every screen and dialog with a full book', async () => {
    const app = await createApp({store: memoryStore(), crypto: globalThis.crypto, clock, makeRemote: () => memoryRemote()});
    await app.createProject({name: 'Home', currency: 'INR', decimals: 2});
    const base = {
        type: 'expense',
        account: 'new:Cash',
        merchant: 'Market',
        note: '',
        tags: '',
        intent: 'need',
        date: '2026-11-14',
        clock: '09:30',
    };
    await app.saveEntry({...base, amount: '120', category: 'new:Food'});
    await app.saveEntry({...base, amount: '80', category: 'new:Snacks', clock: ''});
    await app.saveEntry({
        ...base,
        amount: '600',
        merchant: 'Dinner',
        splits: [
            {category: 'new:Food', amount: '200'},
            {person: 'new:Rahul', amount: '400'},
        ],
    });
    await app.saveEntry({
        ...base,
        amount: '779',
        merchant: 'Instamart',
        intent: 'want',
        splits: [
            {category: 'new:Essentials', amount: '99', intent: 'need'},
            {category: 'new:Snacks', amount: '720', intent: ''},
            {category: 'new:Snacks', amount: '-40', intent: ''},
        ],
    });
    await app.saveEntry({...base, type: 'refund', amount: '20', category: 'new:Food', date: '2026-11-15'});
    await app.saveEntry({...base, type: 'income', amount: '50000', category: '', merchant: 'Salary', date: '2026-11-01'});
    await app.saveEntry({type: 'transfer', amount: '500', from: 'new:Bank', to: 'new:Cash', note: 'ATM', date: '2026-11-13', clock: ''});
    await app.saveEntry({
        ...base,
        amount: '15000',
        merchant: 'Rent',
        category: 'new:Home',
        date: '2026-10-01',
        clock: '',
        repeat: {every: 'month'},
    });
    const ids = Object.fromEntries([...app.boot().categories, ...app.boot().accounts].map((x) => [x.name, x.id]));
    await app.setBudget(ids.Food, '3000');
    await app.mergeCategory(ids.Snacks, ids.Food);
    await start(app);
    await visitEverything('full');

    await click('Dashboard', document.querySelector('nav') ?? document);
    assert.ok(document.querySelector('.cal button.cal-day'), 'the spending calendar has a day to open');
    const info = /** @type {HTMLButtonElement} */ (document.querySelector('main button.info'));
    const hint = /** @type {HTMLElement} */ (info.closest('.card')?.querySelector('.hint'));
    assert.equal(hint.hidden, true, 'hints start hidden');
    info.click();
    assert.deepEqual([hint.hidden, info.getAttribute('aria-expanded')], [false, 'true'], 'the (i) button shows its hint');
    const foodRow = [...document.querySelectorAll('button.stat-row')].find((b) => b.textContent?.includes('Food'));
    assert.ok(foodRow, 'no category row for Food');
    foodRow.click();
    await settle();
    assert.ok(document.querySelector('button[aria-label="Remove filter: Food"]'), 'a category row opens the ledger filtered to it');
    const chipCount = () => document.querySelectorAll('.filter-chip').length;
    assert.equal(chipCount(), 2, "and to the dashboard's dates");
    await click('Clear all');

    await click('Dashboard', document.querySelector('nav') ?? document);
    assert.ok(document.querySelector('.chart-spending_pace'), 'this month has a spending pace');
    assert.ok(document.querySelector('.budget-list .meter i'), "a budget bar marks today's pace");
    /** @type {HTMLButtonElement} */ (document.querySelector('.chart-top_merchants button.stat-row')).click();
    await settle();
    assert.equal(chipCount(), 2, 'a merchant row filters to the merchant and the dates');
    await click('Clear all');

    await click('Dashboard', document.querySelector('nav') ?? document);
    /** @type {HTMLButtonElement} */ (document.querySelector('.cal button.cal-day')).click();
    await settle();
    const pressed = [...document.querySelectorAll('main button[aria-pressed="true"]')].map((b) => b.textContent);
    assert.ok(pressed.includes('Expenses'), `a calendar day opens its expenses only: ${pressed}`);
    await click('Clear all');

    await click('Ledger', document.querySelector('nav') ?? document);
    const options = (label) => [...document.querySelectorAll(`main select[aria-label="${label}"] option`)].map((o) => o.textContent);
    assert.ok(options('Category').includes('Food'), `ledger category filter lists: ${options('Category')}`);
    assert.ok(options('Account').includes('Cash'), `ledger account filter lists: ${options('Account')}`);
    const categoryFilter = /** @type {HTMLSelectElement} */ (document.querySelector('main select[aria-label="Category"]'));
    categoryFilter.value = ids.Food;
    categoryFilter.dispatchEvent(new Event('change'));
    await settle();
    assert.ok(document.querySelector('button[aria-label="Remove filter: Food"]'), 'a chosen filter shows as a chip');
    await click('Clear all');
    assert.ok(!document.querySelector('.active-filters'), 'Clear all removes every filter');
    const firstRow = () => /** @type {HTMLButtonElement} */ (document.querySelector('button.row'));
    firstRow().click();
    await settle();
    assertClean('full: edit dialog');
    await click('Add again', dialog());
    assertClean('full: add again dialog');
    await closeDialog();
    const order = [...document.querySelectorAll('button.row')].find((b) => b.textContent?.includes('Instamart'));
    assert.ok(order, 'no row for the Instamart order');
    assert.match(order.textContent ?? '', /Need.*Want/);
    order.click();
    await settle();
    assert.equal(dialog().querySelectorAll('[aria-label="Part intent"]').length, 3);
    assert.ok(!dialog().querySelector('[aria-label="Intent"]'), 'intent is only ever per item');
    assert.deepEqual(
        [...dialog().querySelectorAll('[aria-label="Part intent"] .active')].map((b) => b.textContent),
        ['Need', 'Want', 'Want'],
        "items without an intent show the entry's",
    );
    assertClean('full: split order dialog');
    await click('Income', dialog());
    assert.ok([...dialog().querySelectorAll('[aria-label="Part intent"]')].every((g) => /** @type {HTMLElement} */ (g).hidden));
    await closeDialog();
    const before = app.ledger().count;
    firstRow().click();
    await settle();
    await click('Delete', dialog());
    assert.equal(app.ledger().count, before - 1);
    await click('Undo');
    assert.equal(app.ledger().count, before);
    await click('Select');
    firstRow().click();
    await settle();
    assert.match(document.body.textContent ?? '', /1 selected/);
    assertClean('full: selecting');
    await click('Accounts', document.querySelector('nav') ?? document);
    const rahul = [...document.querySelectorAll('button.row')].find((b) => b.textContent?.includes('Rahul'));
    assert.ok(rahul, 'no row for Rahul');
    rahul.click();
    await settle();
    assertClean('full: person dialog');
    await click('Settle up', dialog());
    assertClean('full: settle up');
    await closeDialog();
    await click('Categories', document.querySelector('nav') ?? document);
    /** @type {HTMLButtonElement} */ (document.querySelector('button.row')).click();
    await settle();
    assertClean('full: category dialog');
    const categoriesBefore = app.boot().categories.length;
    await click('Delete', dialog());
    // Browsers fire the category dialog's close event late, after the confirmation has opened; happy-dom doesn't.
    dialog().dispatchEvent(new Event('close'));
    await settle();
    assert.ok(dialog().open, 'the delete confirmation stays open');
    assert.match(dialog().textContent ?? '', /Are you sure/);
    await click('Delete', dialog());
    assert.equal(app.boot().categories.length, categoriesBefore - 1, 'the category is deleted');
});

test('notes about other devices read as sentences, and a deleted entry can be restored', async () => {
    const remote = memoryRemote();
    const sync = {repo: 'me/data', token: 't', passphrase: 'correct horse', iterations: 1000};
    const mac = await createApp({store: memoryStore(), crypto: globalThis.crypto, clock, makeRemote: () => remote});
    await mac.createProject({name: 'Home', currency: 'INR', decimals: 2});
    await mac.connect({...sync, deviceName: 'mac'});
    // The phone's edits come a minute after the mac's, so they are the ones kept.
    const later = {...clock, now: () => ({...clock.now(), ms: clock.now().ms + 60000})};
    const phone = await createApp({store: memoryStore(), crypto: globalThis.crypto, clock: later, makeRemote: () => remote});
    await phone.join({...sync, deviceName: 'iphone'});
    const base = {
        type: 'expense',
        account: 'new:Cash',
        category: 'new:Food',
        note: '',
        tags: '',
        intent: 'need',
        date: '2026-11-14',
        clock: '09:30',
    };
    await mac.saveEntry({...base, amount: '80', merchant: 'Cafe'});
    await mac.saveEntry({...base, amount: '40', merchant: 'Bakery'});
    await mac.sync();
    await phone.sync();
    const idOf = (name) =>
        mac
            .ledger()
            .days.flatMap((d) => d.rows)
            .find((r) => r.merchant === name)?.id ?? '';
    const [cafe, bakery] = [idOf('Cafe'), idOf('Bakery')];
    await mac.saveEntry({...mac.getEntry(cafe), note: 'with Asha'});
    await mac.saveEntry({...mac.getEntry(bakery), amount: '45'});
    await phone.deleteEntry(cafe);
    await phone.saveEntry({...phone.getEntry(bakery), amount: '50'});
    await phone.sync();
    await mac.sync();

    await start(mac);
    const notes = () => document.querySelector('.sync-notes')?.textContent ?? '';
    assertClean('notes from another device');
    assert.match(notes(), /iphone deleted Expense "Cafe" while you were editing it here\./);
    assert.match(
        notes(),
        /iphone changed Expense "Bakery" while you were editing it here\. Its version was kept:Amount: −₹45\.00 → −₹50\.00/,
    );
    await click('Restore my version');
    assert.equal(mac.getEntry(cafe).note, 'with Asha', "the deleted entry is back with this device's edit");
    assert.doesNotMatch(notes(), /Cafe/);
    await click('Dismiss');
    assert.ok(!document.querySelector('.sync-notes'), 'no notes left');
});

test('a second submit while the first is saving is ignored, and a failed one can be retried', async () => {
    const app = await createApp({store: memoryStore(), crypto: globalThis.crypto, clock, makeRemote: () => memoryRemote()});
    await app.createProject({name: 'Home', currency: 'INR', decimals: 2});
    await app.createAccount({name: 'Cash'});
    await start(app);
    await click('Entry');
    const form = /** @type {HTMLFormElement} */ (dialog().querySelector('form'));
    const submitButton = /** @type {HTMLButtonElement} */ (form.querySelector('button[type="submit"]'));
    const amount = /** @type {HTMLInputElement} */ (form.querySelector('input[name="amount"]'));
    const submit = () => form.dispatchEvent(new Event('submit', {cancelable: true}));
    const type = (value) => {
        amount.value = value;
        amount.dispatchEvent(new Event('input'));
    };
    type('12,50');
    submit();
    assert.equal(submitButton.disabled, true, 'the button is off while saving');
    await settle();
    assert.match(form.querySelector('.error')?.textContent ?? '', /commas/i);
    assert.equal(submitButton.disabled, false, 'and on again after a failure');
    type('12.50');
    submit();
    submit();
    await settle();
    assert.equal(app.ledger().count, 1);
    assert.equal(dialog().open, false);
});

test('the setup form ignores a second submit', async () => {
    const app = await createApp({store: memoryStore(), crypto: globalThis.crypto, clock, makeRemote: () => memoryRemote()});
    let calls = 0;
    const createProject = app.createProject;
    app.createProject = (input) => {
        calls++;
        return createProject(input);
    };
    await start(app);
    const form = /** @type {HTMLFormElement} */ (document.querySelector('form'));
    /** @type {HTMLInputElement} */ (form.querySelector('input[name="name"]')).value = 'Home';
    form.dispatchEvent(new Event('submit', {cancelable: true}));
    form.dispatchEvent(new Event('submit', {cancelable: true}));
    await settle();
    assert.equal(calls, 1);
    assert.equal(app.boot().needsSetup, false);
});

test('the screen for a second tab', async () => {
    document.body.innerHTML = '<div id="app"></div>';
    const {renderOpenElsewhere} = await import('./setup.js');
    renderOpenElsewhere(document.getElementById('app'));
    assertClean('second tab');
    assert.match(document.body.textContent ?? '', /Fingeist is open in another tab/);
});

test('an app left open uses the time now, and redraws when the day has changed', async () => {
    let now = clock.now();
    const moving = {...clock, now: () => now};
    const app = await createApp({store: memoryStore(), crypto: globalThis.crypto, clock: moving, makeRemote: () => memoryRemote()});
    await app.createProject({name: 'Home', currency: 'INR', decimals: 2});
    await start(app);
    now = {ms: Date.UTC(2026, 10, 20, 16, 15), date: '2026-11-20', clock: '21:45', offset: '+05:30'};
    await click('Entry');
    const value = (name) => /** @type {HTMLInputElement} */ (dialog().querySelector(`input[name="${name}"]`)).value;
    assert.deepEqual([value('date'), value('clock')], ['2026-11-20', '21:45']);
    assert.match(dialog().querySelector('summary')?.textContent ?? '', /^Today/);
    await closeDialog();

    await app.saveEntry({type: 'expense', amount: '321', account: 'new:Cash', category: '', date: '2026-11-20', clock: ''});
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    assert.match(document.querySelector('.summary')?.textContent ?? '', /₹321\.00/, '"This month" reaches today');
    assertClean('a new day');
});

test('with no small-purchase thresholds the dashboard leaves that card out', async () => {
    const app = await createApp({store: memoryStore(), crypto: globalThis.crypto, clock, makeRemote: () => memoryRemote()});
    await app.createProject({name: 'Home', currency: 'INR', decimals: 2});
    await app.saveEntry({type: 'expense', amount: '80', account: 'new:Cash', category: 'new:Food', date: '2026-11-15', clock: '09:30'});
    await start(app);
    assert.match(document.querySelector('.charts')?.parentElement?.parentElement?.textContent ?? '', /Small purchases/);
    await app.saveSettings({name: 'Home', thresholds: [''], monthStart: 1});
    await start(app);
    assertClean('dashboard without thresholds');
    assert.match(document.body.textContent ?? '', /Spending calendar/);
    assert.doesNotMatch(document.body.textContent ?? '', /Small purchases/);
});

test('a sync keeps unsaved Settings text, and saving or leaving clears it', async () => {
    const remote = memoryRemote();
    const app = await createApp({store: memoryStore(), crypto: globalThis.crypto, clock, makeRemote: () => remote});
    await app.createProject({name: 'Home', currency: 'INR', decimals: 2});
    await app.connect({repo: 'me/data', token: 't', deviceName: 'mac', passphrase: 'correct horse', iterations: 1000});
    await start(app);
    const tab = (name) => click(name, document.querySelector('nav') ?? document);
    const input = (name) => /** @type {HTMLInputElement} */ (document.querySelector(`main input[name="${name}"]`));
    const type = (name, value) => {
        input(name).value = value;
        input(name).dispatchEvent(new Event('input', {bubbles: true}));
    };
    const sync = async () => {
        const before = input('name');
        document.dispatchEvent(new Event('visibilitychange'));
        for (let i = 0; i < 50 && input('name') === before; i++) {
            await settle();
        }
        assert.ok(input('name') !== before, 'the sync redrew the screen');
    };
    await tab('Settings');
    type('name', 'Househ');
    await app.saveSettings({name: 'Home', thresholds: ['70'], monthStart: 1});
    await sync();
    assert.deepEqual([input('name').value, input('thresholds').value], ['Househ', '70.00'], 'other fields still update');

    type('name', 'Household');
    document.querySelector('main form')?.dispatchEvent(new Event('submit', {cancelable: true}));
    await settle();
    assert.equal(app.boot().settings.name, 'Household');
    await app.saveSettings({name: 'Family', thresholds: ['70'], monthStart: 1});
    await sync();
    assert.equal(input('name').value, 'Family', 'nothing unsaved is left after saving');

    type('name', 'Abandoned');
    await tab('Ledger');
    await tab('Settings');
    assert.equal(input('name').value, 'Family');
});

test('joining offers to replace an old device, and Settings lists, renames and removes them', async () => {
    const remote = memoryRemote();
    const sync = {repo: 'me/data', token: 't', passphrase: 'correct horse', iterations: 1000};
    const open = () => createApp({store: memoryStore(), crypto: globalThis.crypto, clock, makeRemote: () => remote});
    const mac = await open();
    await mac.createProject({name: 'Home', currency: 'INR', decimals: 2});
    await mac.connect({...sync, deviceName: 'mac'});
    const old = await open();
    await old.join({...sync, deviceName: 'old phone'});

    const app = await open();
    await start(app);
    const form = /** @type {HTMLFormElement} */ (document.querySelectorAll('form')[1]);
    for (const [name, value] of Object.entries({repo: sync.repo, token: 't', deviceName: 'phone', passphrase: sync.passphrase})) {
        /** @type {HTMLInputElement} */ (form.querySelector(`input[name="${name}"]`)).value = value;
    }
    form.dispatchEvent(new Event('submit', {cancelable: true}));
    for (let i = 0; i < 200 && !dialog().open; i++) {
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.match(dialog().textContent ?? '', /Does this replace an old device\?/);
    assertClean('replace dialog');
    const select = /** @type {HTMLSelectElement} */ (dialog().querySelector('select'));
    select.value = app.devices().find((d) => d.name === 'old phone')?.id ?? '';
    await click('Done', dialog());
    dialog()
        .querySelector('form')
        ?.dispatchEvent(new Event('submit', {cancelable: true}));
    await settle();
    const names = () => app.devices().map((d) => d.name);
    assert.deepEqual(names(), ['phone', 'mac']);

    await click('Settings', document.querySelector('nav') ?? document);
    assertClean('settings with devices');
    const openRow = async (name) => {
        const row = [...document.querySelectorAll('main button.row')].find((b) => b.querySelector('strong')?.textContent === name);
        assert.ok(row, `no row for ${name}`);
        /** @type {HTMLButtonElement} */ (row).click();
        await settle();
    };
    await openRow('phone');
    assert.match(dialog().textContent ?? '', /This device · Last change/);
    assert.equal(buttons('Remove from list', dialog()).length, 0, 'this device is removed by erasing it');
    /** @type {HTMLInputElement} */ (dialog().querySelector('input[name="device"]')).value = 'My phone';
    dialog()
        .querySelector('form')
        ?.dispatchEvent(new Event('submit', {cancelable: true}));
    await settle();
    assert.deepEqual(names(), ['My phone', 'mac']);
    await openRow('mac');
    await click('Remove from list', dialog());
    await click('Remove', dialog());
    assert.deepEqual(names(), ['My phone']);
    assertClean('after removing a device');
});

test('choosing Repeat asks for an optional end date', async () => {
    const app = await createApp({store: memoryStore(), crypto: globalThis.crypto, clock, makeRemote: () => memoryRemote()});
    await app.createProject({name: 'Home', currency: 'INR', decimals: 2});
    await app.createAccount({name: 'Cash'});
    await start(app);
    await click('Entry');
    const form = /** @type {HTMLFormElement} */ (dialog().querySelector('form'));
    const until = /** @type {HTMLElement} */ (form.querySelector('[role="group"][aria-label="Repeat until"]'));
    const repeat = /** @type {HTMLSelectElement} */ (form.querySelector('select[name="repeat"]'));
    assert.equal(until.hidden, true, 'only shown for a repeating entry');
    repeat.value = 'month';
    repeat.dispatchEvent(new Event('change'));
    assert.equal(until.hidden, false);
    await click('No end date', until);
    await click('20', until);
    assertClean('repeat end date');
    const amount = /** @type {HTMLInputElement} */ (form.querySelector('input[name="amount"]'));
    amount.value = '500';
    amount.dispatchEvent(new Event('input'));
    const chosen = /** @type {HTMLInputElement} */ (form.querySelector('input[name="until"]'));
    chosen.value = '2027-01-20';
    form.dispatchEvent(new Event('submit', {cancelable: true}));
    await settle();
    assert.deepEqual([app.boot().recurring[0].every, app.boot().recurring[0].until], ['month', '2027-01-20']);
});

test('restoring from an export: a wrong file is explained, a good one is confirmed first', async () => {
    const open = () => createApp({store: memoryStore(), crypto: globalThis.crypto, clock, makeRemote: () => memoryRemote()});
    const old = await open();
    await old.createProject({name: 'Home', currency: 'INR', decimals: 2});
    await old.saveEntry({type: 'expense', amount: '80', account: 'new:Cash', category: 'new:Food', date: '2026-11-14', clock: ''});
    const app = await open();
    await start(app);
    const form = /** @type {HTMLFormElement} */ (document.querySelectorAll('form')[2]);
    const submit = async (text) => {
        const transfer = new page.DataTransfer();
        transfer.items.add(new page.File([text], 'Home.json', {type: 'application/json'}));
        /** @type {any} */ (form.querySelector('input[type="file"]')).files = transfer.files;
        form.dispatchEvent(new Event('submit', {cancelable: true}));
        for (let i = 0; i < 20; i++) {
            await settle();
        }
    };
    await submit('hello');
    assert.match(form.querySelector('.error')?.textContent ?? '', /not a Fingeist JSON export/);
    assert.equal(dialog().open, false);
    await submit(old.exportJson());
    assert.match(dialog().textContent ?? '', /Restore Home\?.*1 entry from .* 1 account or person and 1 category, in INR/);
    assertClean('restore dialog');
    assert.equal(app.boot().needsSetup, true, 'nothing is saved before confirming');
    dialog()
        .querySelector('form')
        ?.dispatchEvent(new Event('submit', {cancelable: true}));
    await settle();
    assert.equal(app.ledger().count, 1);
    assertClean('after restoring');
});
