import assert from 'node:assert/strict'
import test from 'node:test'
import { opensOutside } from '../desktop/links.ts'

const SITE = 'https://apps.meronlabs.com/duckbook'

test('only Google sign-in and Duckbook’s pages under /duckbook/ leave the desktop app', () => {
  for (const url of [
    'https://accounts.google.com/o/oauth2/v2/auth?client_id=x',
    SITE,
    `${SITE}/`,
    `${SITE}/privacy`,
    `${SITE}/terms?from=app#top`,
    `${SITE}/privacy/`,
    'https://apps.meronlabs.com:443/duckbook/terms',
  ])
    assert.ok(opensOutside(url), url)
  for (const url of [
    'https://example.com/',
    'http://accounts.google.com/',
    'https://accounts.google.com.evil.example/',
    'https://evil.example/?https://accounts.google.com/',
    'https://user:pass@accounts.google.com/',
    // The site is a path on a shared host: other paths and lookalikes do not leave.
    'https://apps.meronlabs.com/',
    'https://apps.meronlabs.com/other',
    'https://apps.meronlabs.com/duckbook-evil',
    'https://apps.meronlabs.com/duckbookx',
    'https://apps.meronlabs.com/Duckbook/privacy',
    'https://apps.meronlabs.com/duckbook/../other',
    'https://apps.meronlabs.com/duckbook/%2e%2e/other',
    'https://apps.meronlabs.com/duckbook/%2E%2E%2Fother',
    'https://apps.meronlabs.com/duckbook/..%2fother',
    'https://apps.meronlabs.com/duckbook/%2f..%2fother',
    'https://apps.meronlabs.com/duckbook/privacy%2f..%2f..%2fother',
    'https://apps.meronlabs.com/duckbook/%5c..%5cother',
    'https://apps.meronlabs.com.evil.example/duckbook',
    'https://evil-apps.meronlabs.com/duckbook',
    'https://apps.meronlabs.com@evil.example/duckbook',
    'https://evil.example@apps.meronlabs.com/duckbook',
    'http://apps.meronlabs.com/duckbook/privacy',
    'https://apps.meronlabs.com:8443/duckbook/privacy',
    'file:///C:/Windows/System32/calc.exe',
    'javascript:alert(1)',
    'not a url',
  ])
    assert.equal(opensOutside(url), false, url)
})
