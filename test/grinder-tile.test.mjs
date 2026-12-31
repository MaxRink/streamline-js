import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { grindTileDisplay, grindStepperHidden, parseDeviceNumber } from '../src/modules/grinder-reading.js';
import { stepValue, formatGrind } from '../src/modules/value-format.js';

// ui.js cannot be imported under node (it touches the DOM at module load), so
// the Grind tile's functions are lifted out and run against a tiny fake DOM.
// The wiring assertion below keeps the source functions and the lift in step.
const source = readFileSync(new URL('../src/modules/ui.js', import.meta.url), 'utf8');

function pick(name, async = false) {
    const match = source.match(new RegExp(`(?:export )?${async ? 'async ' : ''}function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\r?\\n\\}`));
    assert.ok(match, `${name} not found in ui.js`);
    return match[0].replace(/^export /, '');
}

function fakeElement() {
    const attributes = new Map();
    const listeners = new Map();
    const style = { fontSize: '', visibility: '', removeProperty(name) { delete this[name]; } };
    return {
        textContent: '', hidden: false, style, attributes,
        setAttribute(name, value) { attributes.set(name, String(value)); },
        getAttribute(name) { return attributes.get(name) ?? null; },
        hasAttribute(name) { return attributes.has(name); },
        removeAttribute(name) { attributes.delete(name); },
        toggleAttribute(name, force) {
            if (force === undefined ? !attributes.has(name) : force) attributes.set(name, '');
            else attributes.delete(name);
            return attributes.has(name);
        },
        addEventListener(type, fn) { (listeners.get(type) ?? listeners.set(type, []).get(type)).push(fn); },
        click() { for (const fn of listeners.get('click') ?? []) fn({ currentTarget: this }); },
    };
}

function harness() {
    const timers = new Map();
    let nextTimer = 0;
    const elements = {
        'grind-value': fakeElement(),
        'grind-source': fakeElement(),
        'grind-minus': fakeElement(),
        'grind-plus': fakeElement(),
    };
    const writes = [];
    const saved = [];
    const applied = [];
    const deps = {
        document: { getElementById: id => elements[id] ?? null },
        window: { app: { saveGrindToActiveProfile: value => saved.push(value) } },
        logger: { debug() {} },
        updateWorkflow: (patch, owner) => { writes.push([patch, owner]); return Promise.resolve(); },
        tileWriteFailed: (what, error) => { throw new Error(`${what}: ${error}`); },
        fitTextToWidth: () => {},
        grindTileDisplay, parseDeviceNumber, grindStepperHidden, stepValue,
        applyPluginSetAsync: async (field, value) => { applied.push([field, value]); return true; },
        flashPlusMinusButton: () => {},
        markTileInteraction: () => {},
        setTimeout: fn => { timers.set(++nextTimer, fn); return nextTimer; },
        clearTimeout: id => timers.delete(id),
    };
    const functions = [
        pick('applyPluginStepAsync', true), pick('holdSteppedGrind'), pick('updateGrindValue'),
        pick('showGrindStepper'), pick('showGrindSource'), pick('updateGrindDisplay'),
        pick('setGrinderAuthority'), pick('setGrinderReading'), pick('setupValueAdjuster'),
    ].join('\n');
    const api = new Function(
        ...Object.keys(deps),
        `let grinderReading = null, workflowGrind = null, grinderReadOnly = false;
         const STEP_VALUE_IDS = { grinderSetting: 'grind-value' };
         const API_DEBOUNCE_MS = 1000;
         ${functions}
         return { applyPluginStepAsync, holdSteppedGrind, updateGrindValue, updateGrindDisplay,
             setGrinderAuthority, setGrinderReading, setupValueAdjuster };`,
    )(...Object.values(deps));
    api.setupValueAdjuster(
        'grind-minus', 'grind-plus', 'grind-value', () => 1, () => 0,
        formatGrind, api.updateGrindValue, api.holdSteppedGrind, () => 40, Number,
    );
    return {
        api, elements, timers, writes, saved, applied,
        fireTimer() { const [id, fn] = [...timers.entries()][0] ?? []; if (fn) { timers.delete(id); fn(); } },
        settle: () => new Promise(resolve => setImmediate(resolve)),
    };
}

test('grind tile: stepping a grinder reading during the debounce holds the stepped value', async () => {
    const h = harness();
    h.api.setGrinderReading('12');
    h.api.updateGrindDisplay({ grinderSetting: null });
    assert.equal(h.elements['grind-value'].textContent, '12');
    assert.equal(h.elements['grind-source'].hidden, false, 'the reading is marked as the grinder\'s');
    assert.equal(h.elements['grind-value'].hasAttribute('data-reading-only'), false, 'bare numeric readings are steppable');

    h.elements['grind-plus'].click();
    assert.equal(h.elements['grind-value'].textContent, '13');
    assert.equal(h.elements['grind-source'].hidden, true, 'the tile now owns a stepped value');
    assert.equal(h.timers.size, 1, 'the write waits for the debounce');
    assert.deepEqual(h.writes, [], 'no write yet');

    // A snapshot changing the reading arrives before the debounced write runs.
    h.api.setGrinderReading('14');
    assert.equal(h.elements['grind-value'].textContent, '13', 'the snapshot does not repaint over the stepped value');
    assert.equal(h.elements['grind-source'].hidden, true);

    h.fireTimer();
    await h.settle();
    assert.deepEqual(h.writes, [[{ context: { grinderSetting: '13.00' } }, 'tiles.grind']]);
    assert.deepEqual(h.saved, ['13.00']);
});

test('grind tile: text readings are shown as reported and + / - and plugin steps do nothing', async () => {
    const h = harness();
    h.api.setGrinderReading('827 ddValueDum');
    h.api.updateGrindDisplay({ grinderSetting: null });
    assert.equal(h.elements['grind-value'].textContent, '827 ddValueDum');
    assert.equal(h.elements['grind-value'].hasAttribute('data-reading-only'), true);
    assert.equal(h.elements['grind-value'].getAttribute('aria-describedby'), 'grind-source');

    h.elements['grind-minus'].click();
    h.elements['grind-plus'].click();
    assert.equal(h.elements['grind-value'].textContent, '827 ddValueDum');
    assert.equal(h.timers.size, 0, 'no debounced write starts');
    assert.equal(await h.api.applyPluginStepAsync('grinderSetting', 1), false);
    assert.deepEqual(h.applied, []);

    // A later bare number is steppable again.
    h.api.setGrinderReading('20');
    assert.equal(h.elements['grind-value'].textContent, '20');
    assert.equal(h.elements['grind-value'].hasAttribute('data-reading-only'), false);
    h.elements['grind-plus'].click();
    assert.equal(h.elements['grind-value'].textContent, '21');
    assert.equal(h.timers.size, 1);
});

test('grind tile: a read-only grinder hides - / + only while its reading owns the tile', () => {
    const h = harness();
    h.api.updateGrindDisplay({ grinderSetting: null });
    h.api.setGrinderReading('83');
    h.api.setGrinderAuthority({ readOnly: true });
    assert.equal(h.elements['grind-value'].textContent, '83');
    assert.equal(h.elements['grind-minus'].style.visibility, 'hidden');
    assert.equal(h.elements['grind-plus'].style.visibility, 'hidden');

    h.api.updateGrindDisplay({ grinderSetting: '15' });
    assert.equal(h.elements['grind-value'].textContent, '15');
    assert.equal(h.elements['grind-minus'].style.visibility, '');
    assert.equal(h.elements['grind-plus'].style.visibility, '');
    assert.equal(h.elements['grind-source'].hidden, true);

    h.api.updateGrindDisplay({ grinderSetting: null });
    assert.equal(h.elements['grind-value'].textContent, '83');
    assert.equal(h.elements['grind-minus'].style.visibility, 'hidden');

    h.api.setGrinderReading(null);
    assert.equal(h.elements['grind-value'].textContent, '—');
    assert.equal(h.elements['grind-minus'].style.visibility, '');
    assert.equal(h.elements['grind-plus'].style.visibility, '');
    assert.equal(h.elements['grind-value'].hasAttribute('data-reading-only'), false);
});

test('grind tile: the grind adjuster is wired to hold the stepped value before the debounce', () => {
    // Wiring guard for the source itself, so the lift above cannot drift from ui.js.
    assert.match(source, /setupValueAdjuster\('grind-minus', 'grind-plus', 'grind-value', grindStepNow,\s*\n\s*\(\) => workflowGrinderRange\.min,\s*\n\s*formatGrind, updateGrindValue, holdSteppedGrind, \(\) => workflowGrinderRange\.max, Number\)/);
});
