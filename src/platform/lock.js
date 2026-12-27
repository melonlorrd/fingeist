// Two open tabs would overwrite each other's saved data, so only one runs the app at a time.

const LOCK = 'fingeist';

/**
 * Resolves once this tab holds the app's lock, which it keeps until it closes. onWait runs if another tab has it.
 * @param {Pick<LockManager, 'request'> | undefined} locks navigator.locks; a browser without it starts at once.
 * @param {() => void} onWait
 */
export async function onlyTab(locks, onWait) {
    if (!locks) {
        return;
    }
    /** @param {LockOptions} options @returns {Promise<boolean>} */
    const take = (options) =>
        new Promise((resolve, reject) => {
            const hold = (lock) => {
                resolve(lock !== null);
                // The lock lasts as long as this promise, so one that never settles keeps it until the tab closes.
                return lock ? new Promise(() => {}) : undefined;
            };
            locks.request(LOCK, options, hold).catch(reject);
        });
    if (!(await take({ifAvailable: true}))) {
        onWait();
        await take({});
    }
}
