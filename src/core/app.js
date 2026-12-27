// What the screens call, put together from its parts. Browser services come in as parameters so all
// of it runs under node --test.

import {catalogApi} from './catalog.js';
import {devicesApi} from './devices.js';
import {entriesApi} from './entries.js';
import {projectMeta} from './fields.js';
import {describeExport, readExport, restoreChanges} from './import.js';
import {githubRemote} from './remote/github.js';
import {syncApi} from './syncing.js';
import {viewsApi} from './views.js';
import {openWorkspace} from './workspace.js';

export {NEW_PREFIX} from './catalog.js';

/**
 * store: async key-value store (load, save, clear). crypto: WebCrypto. clock: now() gives
 * {ms, date, clock, offset}; offsetAt(date, clock) gives the device's offset then, e.g. "+05:30".
 * @param {{store: import('./types.js').Store, crypto: Crypto, fetch?: typeof globalThis.fetch,
 *   clock: import('./workspace.js').Clock,
 *   makeRemote?: (config: {repo: string, token: string}) => import('./types.js').Remote}} services
 */
export async function createApp({store, crypto, fetch, clock, makeRemote = (config) => githubRemote({fetch, ...config})}) {
    let erased = false;
    // A sync still running when the device is erased must not write anything back.
    const writable = {...store, save: async (entries) => (erased ? undefined : store.save(entries))};
    const ws = await openWorkspace({store: writable, crypto, clock});
    const views = viewsApi(ws);
    const sync = syncApi(ws, makeRemote);
    await ws.applyDue();

    return {
        ...views,
        ...entriesApi(ws),
        ...catalogApi(ws),
        ...devicesApi(ws),
        ...sync,

        boot() {
            const status = sync.syncStatus();
            return ws.local.meta ? {...views.bootData(), sync: status} : {needsSetup: true, today: ws.today(), sync: status};
        },

        async createProject({name, currency, decimals}) {
            if (ws.local.meta) {
                throw new Error('A project already exists on this device');
            }
            const meta = projectMeta({name, currency, decimals: Number(decimals), created: ws.today()});
            ws.invalidate();
            await ws.remember({meta});
        },

        /** What a JSON export holds; throws when it can't be restored. */
        describeExport: (text) => describeExport(readExport(text)),

        /** Rebuilds the project of a JSON export on this empty device, in one save. */
        async restoreExport(text) {
            if (ws.local.meta) {
                throw new Error('A project already exists on this device');
            }
            const file = readExport(text);
            await ws.putAll(restoreChanges(file, ws.today()), {meta: file.meta});
            await ws.applyDue();
        },

        /** Removes everything this app stored on this device; the remote is untouched. Start a new app afterwards. */
        async eraseDevice() {
            erased = true;
            await store.clear();
        },
    };
}
