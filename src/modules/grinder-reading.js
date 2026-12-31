// Pure helpers for showing a connected grinder's own reading on the Grind tile.
// DOM-free so node:test can import it; grinder-runtime.js and ui.js do the wiring.

import { formatGrind } from './value-format.js';

/** The reading a snapshot carries: a writable grinder's `setting`, else the read-only `observedSetting`. */
export function deviceSetting(snapshot) {
    const raw = snapshot?.setting ?? snapshot?.observedSetting;
    return typeof raw === 'string' ? raw : null;
}

/** A plain number from a grinder's setting string; null for text such as "espresso/A" or "827 ddValueDum". */
export function parseDeviceNumber(text) {
    if (typeof text !== 'string' || !/^\s*-?\d+(\.\d+)?\s*$/.test(text)) return null;
    const n = Number(text);
    return Number.isFinite(n) ? n : null;
}

/** The grinder's reading as the Grind tile shows it: its own text, trimmed. */
export function readingText(text) {
    return typeof text === 'string' && text.trim() ? text.trim() : null;
}

/**
 * What the Grind tile shows: the workflow's grind, else the connected grinder's own reading
 * (flagged, so the tile can say whose number it is), else a dash.
 */
export function grindTileDisplay(workflowValue, reading) {
    const formatted = formatGrind(workflowValue);
    if (formatted) return { text: formatted, fromGrinder: false };
    const shown = readingText(reading);
    return shown === null ? { text: '—', fromGrinder: false } : { text: shown, fromGrinder: true };
}

/** A grinder that takes a grind-setting command. One without it only reports its dial. */
export function isGrinderSettable(info) {
    return Array.isArray(info?.capabilities) && info.capabilities.includes('grindSetting');
}

/**
 * Hide the Grind tile's -/+ while a connected read-only grinder owns the number: its reading
 * is on the tile. A tile edit would only be overwritten.
 */
export function grindStepperHidden({ readOnlyGrinder, reading, fromGrinder }) {
    if (!readOnlyGrinder || readingText(reading) === null) return false;
    return !!fromGrinder;
}
