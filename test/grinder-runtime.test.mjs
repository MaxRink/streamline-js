import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deviceSetting, isGrinderSettable } from '../src/modules/grinder-reading.js';
import { grindStepFromInfo } from '../src/modules/grinder-step.js';

// grinder-runtime.js wires the grinder snapshot socket and /grinder/info to the
// tile through ui.js/api.js, which cannot be imported under node. Its source is
// evaluated with those dependencies injected, like the old grinder-sync tests.
const source = readFileSync(new URL('../src/modules/grinder-runtime.js', import.meta.url), 'utf8')
    .replace(/^import .*;\r?\n/gm, '')
    .replace(/^export /gm, '');

const settle = () => new Promise(resolve => setImmediate(resolve));
const readOnly = { deviceId: 'grinder-1', capabilities: [], observations: ['setting'] };
const settable = { deviceId: 'grinder-2', capabilities: ['grindSetting'], controls: { grindSetting: { kind: 'numeric', min: 0, max: 40, step: 0.5 } } };

function runtime({ info = null, nextInfo = null } = {}) {
    const h = {
        info, nextInfo, getInfoCalls: 0, readings: [], authorities: [], steps: [],
        sockets: [], connectionListeners: [],
    };
    const deps = {
        connectGrinderSnapshot: (onSnapshot, onOpen) => {
            const socket = {
                onSnapshot, onOpen, closed: false,
                close() { this.closed = true; },
            };
            h.sockets.push(socket);
            return socket;
        },
        getGrinderInfo: async () => {
            h.getInfoCalls += 1;
            return h.nextInfo ? h.nextInfo() : h.info;
        },
        subscribeGrinderConnectionChanges: listener => { h.connectionListeners.push(listener); },
        setGrinderAuthority: value => h.authorities.push(value),
        setGrinderGrindStep: value => h.steps.push(value),
        setGrinderReading: value => h.readings.push(value),
        grindStepFromInfo, deviceSetting, isGrinderSettable,
    };
    const api = new Function(...Object.keys(deps), `${source}\nreturn { initGrinderStep };`)(...Object.values(deps));
    return Object.assign(h, api, {
        socket: () => h.sockets.at(-1),
        async refresh() { for (const listener of h.connectionListeners) listener(); await settle(); },
        async snapshot(data) { h.socket().onSnapshot(data); await settle(); },
        async socketOpen() { h.socket().onOpen?.(); await settle(); },
    });
}

test('runtime: no connected grinder keeps the snapshot socket closed', async () => {
    const h = runtime({ info: null });
    h.initGrinderStep();
    await settle();
    assert.equal(h.sockets.length, 0);
    assert.deepEqual(h.authorities, [{ readOnly: false }]);
    assert.equal(h.steps.at(-1), null);
    assert.equal(h.connectionListeners.length, 1, 'connection changes are watched');
});

test('runtime: a connected read-only grinder opens one snapshot socket and marks the tile read-only', async () => {
    const h = runtime({ info: readOnly });
    h.initGrinderStep();
    await settle();
    assert.equal(h.sockets.length, 1);
    assert.deepEqual(h.authorities.at(-1), { readOnly: true });
    assert.equal(h.steps.at(-1), null);
    await h.snapshot({ state: 'idle', observedSetting: '83' });
    assert.equal(h.readings.at(-1), '83');
    await h.snapshot({ state: 'idle', setting: '12' });
    assert.equal(h.readings.at(-1), '12', 'setting wins when present');
    await h.snapshot({ state: 'idle' });
    assert.equal(h.readings.at(-1), null, 'a snapshot without a setting clears the reading');
});

test('runtime: a settable grinder hands the tile its declared step and authority', async () => {
    const h = runtime({ info: settable });
    h.initGrinderStep();
    await settle();
    assert.equal(h.steps.at(-1), 0.5);
    assert.deepEqual(h.authorities.at(-1), { readOnly: false });
    assert.equal(h.sockets.length, 1);
});

test('runtime: reopening the snapshot socket refreshes /grinder/info', async () => {
    const h = runtime({ info: readOnly });
    h.initGrinderStep();
    await settle();
    assert.equal(h.getInfoCalls, 1);
    const firstSocket = h.socket();
    h.nextInfo = () => settable;
    await h.socketOpen();
    assert.equal(h.getInfoCalls, 2, 'the socket open callback asks Decaid for the grinder info again');
    assert.equal(h.steps.at(-1), 0.5, 'the new info updates the tile step');
    assert.deepEqual(h.authorities.at(-1), { readOnly: false });
    assert.equal(h.sockets.length, 1, 'an already-open socket is kept');
    assert.equal(firstSocket.closed, false);
});

test('runtime: a transient /grinder/info failure keeps the last grinder, only null clears it', async () => {
    const h = runtime({ info: readOnly });
    h.initGrinderStep();
    await settle();
    await h.snapshot({ state: 'idle', observedSetting: '83' });
    const socket = h.socket();
    h.nextInfo = () => undefined;
    await h.refresh();
    assert.equal(h.sockets.length, 1, 'the socket stays for an unanswered info request');
    assert.equal(socket.closed, false);
    assert.equal(h.readings.at(-1), '83', 'the last reading is kept');

    h.nextInfo = () => null;
    await h.refresh();
    assert.equal(h.readings.at(-1), null, 'Decaid saying no grinder clears the reading');
    assert.equal(socket.closed, true, 'and closes the snapshot socket');
    assert.deepEqual(h.authorities.at(-1), { readOnly: false });
});

test('runtime: a late answer from an older refresh cannot overwrite a newer one', async () => {
    const h = runtime({ info: readOnly });
    h.initGrinderStep();
    await settle();
    let resolveOlder;
    const older = new Promise(resolve => { resolveOlder = resolve; });
    const calls = [older, Promise.resolve(null)];
    h.getInfoCalls = 0;
    h.nextInfo = () => calls.shift();
    const [listener] = h.connectionListeners;
    const first = listener(); // older refresh pending
    await listener();         // newer refresh answers null (no grinder)
    await settle();
    resolveOlder(settable);
    await first;
    await settle();
    assert.equal(h.sockets.length, 1, 'the older answer does not keep or open another socket');
    assert.equal(h.readings.at(-1), null, 'the newer no-grinder answer stands');
    assert.deepEqual(h.authorities.at(-1), { readOnly: false });
});

test('runtime: a disconnect and reconnect re-reads /grinder/info through the connection listener', async () => {
    const h = runtime({ info: readOnly });
    h.initGrinderStep();
    await settle();
    const first = h.socket();
    h.nextInfo = () => null;
    await h.refresh();
    assert.equal(first.closed, true);
    h.nextInfo = () => settable;
    await h.refresh();
    assert.equal(h.sockets.length, 2, 'a new grinder opens a fresh snapshot socket');
    assert.equal(h.steps.at(-1), 0.5);
    assert.deepEqual(h.authorities.at(-1), { readOnly: false });
});
