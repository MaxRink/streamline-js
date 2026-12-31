import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { embeddedPageUrl, fitOverlaySize, parseNumpadInput } from '../src/modules/plugin-surfaces.js';
import { pluginUiUrl } from '../src/settings/plugin-view.js';

// plugin-overlay.js touches the DOM at import time only inside its functions, but
// imports browser-facing modules (api/i18n), so the source is evaluated with its
// imports removed and the small DOM it uses supplied by hand.
const source = readFileSync(new URL('../src/modules/plugin-overlay.js', import.meta.url), 'utf8')
    .replace(/^import .*;\r?\n/gm, '')
    .replace(/^export /gm, '');

class Element extends EventTarget {
    constructor(tag, document) {
        super();
        this.tag = tag;
        this.document = document;
        this.attributes = {};
        this.dataset = {};
        this.children = [];
        this.isConnected = false;
        this.open = false;
        this.textContent = '';
        this.style = styleObject();
    }
    setAttribute(name, value) { this.attributes[name] = String(value); }
    getAttribute(name) { return this.attributes[name] ?? null; }
    appendChild(child) {
        child.isConnected = true;
        child.parent = this;
        this.children.push(child);
        return child;
    }
    append(...nodes) {
        for (const node of nodes) {
            if (typeof node === 'object') this.appendChild(node);
        }
    }
    remove() {
        this.isConnected = false;
        this.removed = true;
        if (this.parent) this.parent.children = this.parent.children.filter(c => c !== this);
    }
    focus() { this.document.activeElement = this; }
    showModal() { this.open = true; }
    close() { this.open = false; this.dispatchEvent(new Event('close')); }
    dispatchEvent(event) {
        if (!event.target) Object.defineProperty(event, 'target', { value: this });
        return super.dispatchEvent(event);
    }
}

function styleObject() {
    let props = {};
    return new Proxy({
        get cssText() { return Object.entries(props).map(([k, v]) => `${k}:${v}`).join(';'); },
        set cssText(value) {
            props = {};
            for (const part of String(value).split(';')) {
                const colon = part.indexOf(':');
                if (colon < 0) continue;
                const name = part.slice(0, colon).trim().replace(/-([a-z])/g, (_, c) => c.toUpperCase());
                const val = part.slice(colon + 1).trim();
                if (name) props[name] = val;
            }
        },
    }, {
        get(target, prop) { return prop in target ? target[prop] : props[prop]; },
        set(target, prop, value) {
            if (prop === 'cssText') { target.cssText = value; return true; }
            props[prop] = value;
            return true;
        },
    });
}

function harness({ theme = 'dark' } = {}) {
    const timers = new Map();
    let nextTimer = 0;
    const document = {
        activeElement: null,
        documentElement: { getAttribute: name => (name === 'data-theme' ? theme : null) },
        body: { children: [], appendChild(child) { child.isConnected = true; child.parent = this; this.children.push(child); } },
        createElement(tag) {
            const el = new Element(tag, document);
            if (tag === 'iframe') el.contentWindow = { postMessage() {} };
            return el;
        },
        listeners: new EventTarget(),
        addEventListener(...args) { this.listeners.addEventListener(...args); },
        removeEventListener(...args) { this.listeners.removeEventListener(...args); },
    };
    const window = new EventTarget();
    window.location = { href: 'http://skin.local:24803/index.html', assigned: [], assign(url) { this.assigned.push(url); } };
    window.innerWidth = 1280;
    window.innerHeight = 800;
    const api = new Function(
        'API_BASE_URL', 'logger', 'getTranslation', 'getCurrentLanguage', 'languageTag',
        'parseNumpadInput', 'fitOverlaySize', 'embeddedPageUrl', 'pluginUiUrl',
        'window', 'document', 'navigator', 'setTimeout', 'clearTimeout', 'URL',
        `${source}\nreturn { openPluginOverlay, openPageOverlay, closePluginOverlay, isPluginOverlayOpen };`,
    )(
        'http://decaid.local:8080/api/v1', { warn() {} },
        key => key, () => 'de', lang => lang,
        parseNumpadInput, fitOverlaySize, embeddedPageUrl, pluginUiUrl,
        window, document, { userActivation: { isActive: true } },
        (fn, ms) => { timers.set(++nextTimer, { fn, ms }); return nextTimer; },
        id => timers.delete(id),
        URL,
    );
    return {
        api, window, document, timers,
        dialog: () => document.body.children.find(el => el.tag === 'dialog'),
        frame: () => document.body.children.find(el => el.tag === 'dialog')?.children.find(el => el.tag === 'iframe'),
        message(data, { origin = 'http://decaid.local:8080', source = undefined } = {}) {
            const event = new Event('message');
            Object.defineProperties(event, {
                data: { value: data },
                origin: { value: origin },
                source: { value: source === undefined ? this.frame()?.contentWindow : source },
            });
            window.dispatchEvent(event);
        },
    };
}

const HREF = 'http://decaid.local:8080/api/v1/plugins/grinder.reaplugin/diagnostics?ui=1&deviceId=grinder-1';
const FRAME_ORIGIN = 'http://decaid.local:8080';
const mainCss = readFileSync(new URL('../src/css/main.css', import.meta.url), 'utf8');

test('the overlay background token is defined in both themes, never the undefined --bg', () => {
    const raw = readFileSync(new URL('../src/modules/plugin-overlay.js', import.meta.url), 'utf8');
    assert.doesNotMatch(raw, /var\(--bg(?![a-z-])/, 'the undefined --bg token is not used');
    assert.equal((raw.match(/var\(--bgmain-color,#fff\)/g) ?? []).length, 2, 'dialog and grace background use --bgmain-color');
    const block = selector => [...mainCss.matchAll(new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([\\s\\S]*?)\\n\\}`, 'g'))]
        .map(m => m[1]).join('\n');
    const token = source => { const m = source.match(/--bgmain-color\s*:\s*([^;]+);/); return m?.[1].trim().toUpperCase(); };
    assert.equal(token(block(':root')), '#FFFFFF', '--bgmain-color is the light skin background');
    assert.equal(token(block("[data-theme='dark']")), '#101217', '--bgmain-color follows the dark theme');
});

test('page overlay uses the skin background token in both light and dark themes', () => {
    for (const theme of ['light', 'dark']) {
        const h = harness({ theme });
        h.api.openPageOverlay(HREF, 'Settings');
        const dialog = h.dialog(), frame = h.frame();
        assert.equal(dialog.style.background, 'var(--bgmain-color,#fff)', `${theme}: the dialog background follows the skin token`);
        assert.match(frame.src, new RegExp(`[?&]theme=${theme}(?:&|$)`), `${theme}: the page is told the theme`);
        assert.equal(frame.style.background, '#fff', `${theme}: a plain page starts on the white canvas`);
        h.message({ type: 'streamline:ready' });
        assert.equal(frame.style.background, 'transparent', `${theme}: an embedded page reveals the skin background`);
        h.api.closePluginOverlay();
    }
});

test('page overlay opens the page embedded, themed and focused on its Close button', () => {
    const h = harness();
    const opener = h.document.createElement('button');
    opener.isConnected = true;
    opener.focus();
    h.api.openPageOverlay(HREF, 'Diagnostics');
    const dialog = h.dialog();
    const frame = h.frame();
    assert.ok(dialog && frame, 'dialog and frame were appended');
    assert.equal(h.api.isPluginOverlayOpen(), true);
    assert.equal(dialog.dataset.agentId, 'plugin-overlay:page');
    assert.equal(frame.src, `${HREF}&embed=1&theme=dark&lang=de`);
    assert.equal(frame.style.background, '#fff', 'a page that never announces ready gets a white canvas');
    assert.equal(frame.attributes.sandbox, 'allow-scripts allow-same-origin allow-forms');
    const closeButton = dialog.children.find(el => el.tag === 'button');
    assert.equal(closeButton.getAttribute('aria-label'), 'Close');
    assert.equal(h.document.activeElement, closeButton, 'the skin close button takes focus');
    assert.ok(dialog.children.some(el => el.tag === 'p'), 'the Open anyway line is under the frame');
});

test('page overlay accepts ready and close only from its own frame on its origin', () => {
    const h = harness();
    const opener = h.document.createElement('button');
    opener.isConnected = true;
    opener.focus();
    let closed = 0, after = 0;
    h.api.openPageOverlay(HREF, 'Settings', { onClose: () => closed++, afterClose: () => after++ });
    const dialog = h.dialog();
    const frame = h.frame();

    h.message({ type: 'streamline:ready' }, { origin: 'http://evil.test' });
    assert.equal(frame.style.background, '#fff', 'a foreign origin cannot theme it');
    h.message({ type: 'streamline:ready' }, { source: {} });
    assert.equal(frame.style.background, '#fff', 'another window cannot theme it');
    h.message({ type: 'streamline:ready' });
    assert.equal(frame.style.background, 'transparent', 'a plugin-ui ready message uses the skin background');

    h.message({ type: 'streamline:close' }, { origin: 'http://evil.test' });
    assert.equal(dialog.removed, undefined, 'a foreign origin cannot close it');
    h.message({ type: 'streamline:close' }, { source: {} });
    assert.equal(dialog.removed, undefined, 'another window cannot close it');
    h.message({ type: 'streamline:close' });
    assert.equal(dialog.removed, true, 'the page Done/close message closes the dialog');
    assert.equal(h.api.isPluginOverlayOpen(), false);
    assert.equal(closed, 1);
    assert.equal(after, 1);
    assert.equal(h.document.activeElement, opener, 'closing returns focus to the opener');
});

test('page overlay close button, backdrop tap and Escape close it and return focus', () => {
    for (const close of ['button', 'backdrop', 'dialog-close']) {
        const h = harness();
        const opener = h.document.createElement('button');
        opener.isConnected = true;
        opener.focus();
        h.api.openPageOverlay(HREF, 'Settings');
        const dialog = h.dialog();
        if (close === 'button') dialog.children.find(el => el.tag === 'button' && el.getAttribute('aria-label') === 'Close').dispatchEvent(new Event('click'));
        else if (close === 'backdrop') dialog.dispatchEvent(Object.defineProperty(new Event('click'), 'target', { value: dialog }));
        else dialog.dispatchEvent(new Event('close'));
        assert.equal(dialog.removed, true, `${close} closes it`);
        assert.equal(h.api.isPluginOverlayOpen(), false);
        assert.equal(h.document.activeElement, opener, `${close} returns focus`);
    }
});

test('a re-rendered opener gets focus back through findOpener after close', () => {
    const h = harness();
    const opener = h.document.createElement('button');
    opener.isConnected = true;
    opener.focus();
    const replacement = h.document.createElement('button');
    h.api.openPageOverlay(HREF, 'Set up', {
        afterClose: () => { opener.remove(); replacement.isConnected = true; },
        findOpener: () => replacement,
    });
    const dialog = h.dialog();
    dialog.children.find(el => el.tag === 'button' && el.getAttribute('aria-label') === 'Close').dispatchEvent(new Event('click'));
    assert.equal(h.document.activeElement, replacement);
});

test('only one overlay opens at a time, and a plugin overlay still requires ready', () => {
    const h = harness();
    const plugin = { id: 'demo.reaplugin', name: 'Demo', api: [{ id: 'ui', type: 'http' }] };
    h.api.openPluginOverlay(plugin, { view: 'main' }, 'http://skin.local:24803/');
    const first = h.dialog();
    h.api.openPageOverlay(HREF, 'Settings');
    assert.equal(h.document.body.children.filter(el => el.tag === 'dialog').length, 1, 'a second overlay is ignored');
    assert.equal(first.dataset.agentId, 'plugin-overlay:demo.reaplugin');
    const frame = h.frame();
    h.message({ type: 'streamline:ready' }, { origin: 'http://evil.test' });
    assert.equal(h.timers.size, 1, 'foreign ready does not clear the fallback timer');
    h.message({ type: 'streamline:ready' }, { origin: 'http://decaid.local:8080' });
    assert.equal(h.timers.size, 0, 'the frame ready clears the fallback timer');
    assert.equal(frame.style.background, undefined, 'plugin overlays keep their own frame background');
    h.api.closePluginOverlay();
    assert.equal(first.removed, true);
});

test('an overlay that never reports ready falls back to navigating to its page', () => {
    const h = harness();
    const plugin = { id: 'demo.reaplugin', name: 'Demo', api: [{ id: 'ui', type: 'http' }] };
    const pageUrl = 'http://skin.local:24803/index.html';
    h.api.openPluginOverlay(plugin, { view: 'main' }, pageUrl);
    const [timer] = [...h.timers.values()];
    assert.equal(timer.ms, 3000);
    timer.fn();
    assert.deepEqual(h.window.location.assigned, [pageUrl]);
    assert.equal(h.api.isPluginOverlayOpen(), false);
});
