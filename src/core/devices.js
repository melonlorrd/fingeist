// The devices that sync this project: listing, renaming and removing them. Removing one only takes it off the list;
// everything it wrote stays, since new devices rebuild the book from every device's files.

import {clockMs, ZERO_CLOCK} from './clock.js';
import {requiredText} from './records.js';
import {recordState} from './state.js';
import {dateAt} from './time.js';

/** @param {import('./workspace.js').Workspace} ws */
export function devicesApi(ws) {
    const {local, book} = ws;

    /** The newest stamp of each device that still counts somewhere in the book. */
    function latestStamps() {
        /** @type {Map<string, string>} */
        const latest = new Map();
        for (const {fields, tomb} of Object.values(book.winners)) {
            for (const {clock, device} of [...Object.values(fields), ...(tomb ? [tomb] : [])]) {
                if (clock > (latest.get(device) ?? ZERO_CLOCK)) {
                    latest.set(device, clock);
                }
            }
        }
        return latest;
    }

    return {
        /** The devices on the list, this one first; it is listed even if another device removed it. Empty without sync. */
        devices() {
            if (!local.remote) {
                return [];
            }
            const names = ws.view().devices;
            const latest = latestStamps();
            const {offset} = ws.clock.now();
            return [local.deviceId, ...Object.keys(names).filter((id) => id !== local.deviceId)]
                .map((id) => {
                    const stamp = latest.get(id);
                    return {
                        id,
                        name: names[id] || String(recordState(book.winners, 'device', id)?.values.name || 'Unnamed device'),
                        current: id === local.deviceId,
                        lastChange: stamp ? dateAt(clockMs(stamp), offset) : '',
                    };
                })
                .sort((a, b) => Number(b.current) - Number(a.current) || a.name.localeCompare(b.name));
        },

        renameDevice: async (id, name) => ws.putChanged('device', id, {name: requiredText(name, 'device name')}),

        async removeDevice(id) {
            if (id === local.deviceId) {
                throw new Error('To remove this device, erase it');
            }
            await ws.remove('device', id);
        },
    };
}
