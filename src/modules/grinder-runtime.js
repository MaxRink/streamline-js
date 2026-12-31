import { connectGrinderSnapshot, getGrinderInfo, subscribeGrinderConnectionChanges } from './api.js';
import { setGrinderAuthority, setGrinderGrindStep, setGrinderReading } from './ui.js';
import { grindStepFromInfo } from './grinder-step.js';
import { deviceSetting, isGrinderSettable } from './grinder-reading.js';

let started = false;
let socket = null;
let info = null; // GET /grinder/info, last known answer (null = no grinder connected)
let refreshes = 0;

function syncReadingSocket() {
    if (!info) { socket?.close(); socket = null; return; }
    if (socket) return;
    socket = connectGrinderSnapshot(
        snapshot => setGrinderReading(deviceSetting(snapshot)),
        // Every (re)open is also a fresh chance to learn the grinder's info: a
        // snapshot may report a device that changed while the socket was down.
        () => refreshGrinder(),
    );
}

// The Grind tile's -/+ step follows the connected grinder, and a read-only grinder's
// reading is shown on the tile while the workflow names no grind. Read at load, when
// the snapshot socket opens and whenever a grinder connects or disconnects (Decaid's
// devices feed says so), not on a timer. A failed read keeps what was last known;
// only Decaid saying no grinder (503 -> null) clears it.
async function refreshGrinder() {
    const refresh = ++refreshes;
    const next = await getGrinderInfo();
    if (refresh !== refreshes || next === undefined) return;
    info = next;
    setGrinderGrindStep(grindStepFromInfo(next));
    if (!next) setGrinderReading(null);
    setGrinderAuthority({ readOnly: !!next && !isGrinderSettable(next) });
    syncReadingSocket();
}

export function initGrinderStep() {
    if (started) return;
    started = true;
    refreshGrinder();
    subscribeGrinderConnectionChanges(refreshGrinder);
}
