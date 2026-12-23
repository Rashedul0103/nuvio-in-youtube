import { test } from 'node:test';
import * as assert from 'node:assert/strict';

import { generateMorpheRepoFiles } from '../src/lib/morpheRepoGenerator';
import { addonSupportsResource, normalizeManifestUrl } from '../src/lib/stremioClient';
import { DEFAULT_PATCH_CONFIG } from '../src/lib/storage';

test('generated Morphe patch uses the lifecycle-backed launcher hook', () => {
  const files = generateMorpheRepoFiles({
    ...DEFAULT_PATCH_CONFIG,
    patchGroup: 'app.tubestream',
    placement: 'logo-slot',
    youtubeTargetVersion: '21.35.448',
  });

  const fingerprints = files.find(file => file.path.endsWith('/Fingerprints.kt'));
  const patch = files.find(file => file.path.endsWith('/StremioPatch.kt'));

  assert.ok(fingerprints, 'Fingerprints.kt should be generated');
  assert.ok(patch, 'StremioPatch.kt should be generated');
  assert.match(fingerprints.content, /MainActivityTargets/);
  assert.match(fingerprints.content, /WatchWhileActivity/);
  assert.doesNotMatch(fingerprints.content, /youtube_logo|toolbar_logo|TopBarLogoFingerprint/);
  assert.match(patch.content, /onHostActivityResume/);
  assert.match(patch.content, /invoke-static\/range \{p0 \.\. p0\}/);
  assert.match(patch.content, /Could not locate a supported YouTube lifecycle method/);
  assert.doesNotMatch(patch.content, /TopBarLogoFingerprint|TopBarMenuFingerprint|YouMenuEntryFingerprint/);
});

test('generated Android manifest is present for Gradle manifest processing', () => {
  const files = generateMorpheRepoFiles(DEFAULT_PATCH_CONFIG);
  const manifest = files.find(file => file.path === 'extensions/stremio/src/main/AndroidManifest.xml');
  assert.ok(manifest);
  assert.match(manifest.content, /<manifest\s*\/>/);
});

test('manifest URL normalization accepts Stremio links and appends manifest.json', () => {
  assert.equal(
    normalizeManifestUrl('stremio://example.com/addon'),
    'https://example.com/addon/manifest.json'
  );
  assert.equal(
    normalizeManifestUrl('https://example.com/addon/manifest.json'),
    'https://example.com/addon/manifest.json'
  );
});

test('addon resource matching respects resource type and id prefixes', () => {
  const manifest = {
    id: 'test.addon',
    version: '1.0.0',
    name: 'Test Addon',
    types: ['movie', 'series'],
    resources: [
      { name: 'stream', types: ['movie'], idPrefixes: ['tt'] },
      'catalog',
    ],
  };

  assert.equal(addonSupportsResource(manifest, 'stream', 'movie', 'tt123'), true);
  assert.equal(addonSupportsResource(manifest, 'stream', 'series', 'tt123'), false);
  assert.equal(addonSupportsResource(manifest, 'stream', 'movie', 'kitsu:123'), false);
  assert.equal(addonSupportsResource(manifest, 'catalog', 'series'), true);
});
