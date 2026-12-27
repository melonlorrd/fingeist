// Runs public/sw.js against a fake cache and network.

import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';

const SOURCE = readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8');
const SCOPE = 'https://app.test/';

const pageFor = (version) => `<script src="./assets/app-${version}.js"></script>`;

/** A service worker whose server has one version deployed; broken lists paths the server fails to deliver. */
function worker() {
    const files = new Map();
    const handlers = {};
    const server = {version: 1, broken: new Set()};
    const href = (request) => new URL(request.url ?? request, SCOPE).href;
    const fetch = async (request) => {
        const path = href(request).slice(SCOPE.length);
        if (server.broken.has(path)) {
            throw new TypeError('Failed to fetch');
        }
        if (path.startsWith('assets/') && path !== `assets/app-${server.version}.js`) {
            return new Response('', {status: 404});
        }
        return new Response(path === '' ? pageFor(server.version) : path);
    };
    const cache = {
        match: async (request) => files.get(href(request))?.clone(),
        put: async (request, response) => void files.set(href(request), response),
        async add(request) {
            const response = await fetch(request);
            if (!response.ok) {
                throw new TypeError('bad response');
            }
            files.set(href(request), response);
        },
        addAll: (requests) => Promise.all(requests.map((r) => cache.add(r))),
        keys: async () => [...files.keys()].map((url) => ({url})),
        delete: async (request) => files.delete(href(request)),
    };
    const self = {
        registration: {scope: SCOPE},
        location: new URL(SCOPE),
        clients: {claim: async () => {}},
        skipWaiting: async () => {},
        addEventListener: (type, handler) => {
            handlers[type] = handler;
        },
    };
    runInNewContext(SOURCE, {self, caches: {open: async () => cache}, fetch, URL, Response, setTimeout, Promise, Set});
    const send = async (type, event = {}) => {
        let work;
        handlers[type]({
            ...event,
            waitUntil: (promise) => {
                work = promise;
            },
        });
        await work;
    };
    const cachedPage = async () => (await cache.match('./'))?.text();
    const cachedAssets = () => [...files.keys()].filter((url) => url.includes('/assets/')).map((url) => url.slice(SCOPE.length));
    return {server, send, cachedPage, cachedAssets};
}

test('installing caches the page and its assets', async () => {
    const sw = worker();
    await sw.send('install');
    assert.deepEqual([await sw.cachedPage(), sw.cachedAssets()], [pageFor(1), ['assets/app-1.js']]);
});

for (const [how, update] of [
    ['a check for updates', (sw) => sw.send('message', {data: 'check-update'})],
    ['installing a new service worker', (sw) => sw.send('install').catch(() => {})],
]) {
    test(`${how} cut short keeps the old version whole, and the next one completes it`, async () => {
        const sw = worker();
        await sw.send('install');
        sw.server.version = 2;
        sw.server.broken.add('assets/app-2.js');
        await update(sw);
        assert.deepEqual([await sw.cachedPage(), sw.cachedAssets()], [pageFor(1), ['assets/app-1.js']]);
        sw.server.broken.clear();
        await update(sw);
        assert.deepEqual([await sw.cachedPage(), sw.cachedAssets()], [pageFor(2), ['assets/app-2.js']]);
    });
}
