import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEV_PLAY_MODE_STORAGE_KEY,
  IS_DEV_PLAY_MODE_ENV,
  LEGACY_PLAY_MODE_STORAGE_KEY,
  clearLegacyPlayModePreferenceInStorage,
  isDevPlayModeEnv,
  resolveInitialPlayMode,
} from './playMode.ts';

test('dev session key is the fresh session-only key, legacy key is only cleaned up', () => {
  assert.equal(DEV_PLAY_MODE_STORAGE_KEY, 'mazle_dev_play_mode_v1');
  assert.equal(LEGACY_PLAY_MODE_STORAGE_KEY, 'mazle_play_mode');
});

test('production build ignores dev session storage and always resolves classic', () => {
  assert.equal(resolveInitialPlayMode({ isDevEnv: false, devStoredMode: 'classic' }), 'classic');
  assert.equal(resolveInitialPlayMode({ isDevEnv: false, devStoredMode: 'trail' }), 'classic');
  assert.equal(resolveInitialPlayMode({ isDevEnv: false, devStoredMode: null }), 'classic');
  assert.equal(resolveInitialPlayMode({ isDevEnv: false, devStoredMode: 'garbage' }), 'classic');
});

test('dev build defaults to classic with no session override', () => {
  assert.equal(resolveInitialPlayMode({ isDevEnv: true, devStoredMode: null }), 'classic');
  assert.equal(resolveInitialPlayMode({ isDevEnv: true, devStoredMode: 'classic' }), 'classic');
  assert.equal(resolveInitialPlayMode({ isDevEnv: true, devStoredMode: 'garbage' }), 'classic');
});

test('dev build restores trail only from an explicit trail session value', () => {
  assert.equal(resolveInitialPlayMode({ isDevEnv: true, devStoredMode: 'trail' }), 'trail');
});

test('env gate accepts only dev and dev-test', () => {
  assert.equal(isDevPlayModeEnv('dev'), true);
  assert.equal(isDevPlayModeEnv('dev-test'), true);
  assert.equal(isDevPlayModeEnv('prod'), false);
  assert.equal(isDevPlayModeEnv('production'), false);
  assert.equal(isDevPlayModeEnv('staging'), false);
  assert.equal(isDevPlayModeEnv(undefined), false);
  assert.equal(isDevPlayModeEnv(''), false);
});

test('module env constant matches pure env check for process.env', () => {
  assert.equal(IS_DEV_PLAY_MODE_ENV, isDevPlayModeEnv(process.env.NEXT_PUBLIC_ENV));
});

test('legacy cleanup removes only mazle_play_mode and never reads or writes another key', () => {
  const calls = [];
  const fakeStorage = {
    removeItem(key) {
      calls.push(['removeItem', key]);
    },
    getItem() {
      calls.push(['getItem']);
      return null;
    },
    setItem() {
      calls.push(['setItem']);
    },
  };

  clearLegacyPlayModePreferenceInStorage(fakeStorage);

  assert.deepEqual(calls, [['removeItem', 'mazle_play_mode']]);
});

test('legacy cleanup tolerates missing storage and storage errors', () => {
  assert.doesNotThrow(() => clearLegacyPlayModePreferenceInStorage(null));
  assert.doesNotThrow(() => clearLegacyPlayModePreferenceInStorage(undefined));
  assert.doesNotThrow(() =>
    clearLegacyPlayModePreferenceInStorage({
      removeItem() {
        throw new Error('blocked');
      },
    })
  );
});
