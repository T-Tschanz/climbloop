import test from 'node:test';
import assert from 'node:assert/strict';
import { assertPublicV1 } from '../lib/draft/contracts';

test('reject incompatible versions and player identifiers even in nested payloads', () => {
  assert.doesNotThrow(() => assertPublicV1({version:1, teams:[[22]]}));
  for(const value of [{},null,{version:2}, {version:1, allies:[{puuid:'test'}]}, {version:1, authorization:'mock'}]) {
    assert.throws(() => assertPublicV1(value));
  }
});
