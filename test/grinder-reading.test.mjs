import test from 'node:test';
import assert from 'node:assert/strict';
import { deviceSetting, parseDeviceNumber, readingText, grindTileDisplay, isGrinderSettable, grindStepperHidden } from '../src/modules/grinder-reading.js';

test('deviceSetting: setting, else observedSetting, strings only', () => {
    assert.equal(deviceSetting({ setting: '200', observedSetting: '5' }), '200');
    assert.equal(deviceSetting({ observedSetting: '12.5' }), '12.5');
    assert.equal(deviceSetting({ state: 'idle' }), null);
    assert.equal(deviceSetting({ setting: 200 }), null);
    assert.equal(deviceSetting(null), null);
});

test('parseDeviceNumber: bare numbers only, never a number with a unit', () => {
    assert.equal(parseDeviceNumber('200'), 200);
    assert.equal(parseDeviceNumber(' 5.2 '), 5.2);
    assert.equal(parseDeviceNumber('83'), 83);
    assert.equal(parseDeviceNumber('827 ddValueDum'), null);
    assert.equal(parseDeviceNumber('3 B'), null);
    assert.equal(parseDeviceNumber('12.5 mm'), null);
    assert.equal(parseDeviceNumber('espresso/A'), null);
    assert.equal(parseDeviceNumber('5A'), null);
    assert.equal(parseDeviceNumber('1e3'), null);
    assert.equal(parseDeviceNumber(''), null);
    assert.equal(parseDeviceNumber(7), null);
});

test('readingText: the reading as the grinder reports it, trimmed', () => {
    assert.equal(readingText(' 827 ddValueDum '), '827 ddValueDum');
    assert.equal(readingText(' 5.25 '), '5.25');
    assert.equal(readingText('83'), '83');
    assert.equal(readingText(' espresso/A '), 'espresso/A');
    assert.equal(readingText('   '), null);
    assert.equal(readingText(null), null);
});

test('grindTileDisplay: the workflow grind wins, else the grinder reading, else a dash', () => {
    assert.deepEqual(grindTileDisplay('15.00', '83'), { text: '15', fromGrinder: false });
    assert.deepEqual(grindTileDisplay('5.25', null), { text: '5.25', fromGrinder: false });
    assert.deepEqual(grindTileDisplay(null, '827 ddValueDum'), { text: '827 ddValueDum', fromGrinder: true });
    assert.deepEqual(grindTileDisplay(null, '83'), { text: '83', fromGrinder: true });
    assert.deepEqual(grindTileDisplay(undefined, 'espresso/A'), { text: 'espresso/A', fromGrinder: true });
    assert.deepEqual(grindTileDisplay('', '83'), { text: '83', fromGrinder: true });
    assert.deepEqual(grindTileDisplay(null, null), { text: '—', fromGrinder: false });
    assert.deepEqual(grindTileDisplay(null, ' '), { text: '—', fromGrinder: false });
});

test('a grinder is settable only with the grindSetting capability', () => {
    assert.equal(isGrinderSettable({ capabilities: ['grindSetting'] }), true);
    assert.equal(isGrinderSettable({ capabilities: ['rpmControl'] }), false);
    assert.equal(isGrinderSettable({}), false);
    assert.equal(isGrinderSettable(null), false);
});

test('grindStepperHidden: a read-only grinder hides -/+ while its reading is on the tile', () => {
    assert.equal(grindStepperHidden({ readOnlyGrinder: true, reading: '83', fromGrinder: true }), true);
    assert.equal(grindStepperHidden({ readOnlyGrinder: true, reading: '827 ddValueDum', fromGrinder: true }), true);
    assert.equal(grindStepperHidden({ readOnlyGrinder: true, reading: '83', fromGrinder: false }), false);
    assert.equal(grindStepperHidden({ readOnlyGrinder: true, reading: null, fromGrinder: true }), false);
    assert.equal(grindStepperHidden({ readOnlyGrinder: false, reading: '83', fromGrinder: true }), false);
});
