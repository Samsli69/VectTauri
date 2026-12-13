// Exercise shipped modules in a clean browser without a live chat or any server.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const browser = await chromium.launch();
try {
    const page = await browser.newPage();
    await page.route('**/*', route => {
        const { origin, pathname } = new URL(route.request().url());
        if (origin !== 'http://replay.invalid') return route.abort();
        if (pathname === '/tests/rp-browser.html') return route.fulfill({ path: fileURLToPath(new URL('./rp-browser.html', import.meta.url)) });
        if (!/^\/src\/[\w./-]+\.js$/.test(pathname)) return route.abort();
        return route.fulfill({ path: fileURLToPath(new URL('..' + pathname, import.meta.url)), contentType: 'text/javascript' });
    });
    await page.goto('http://replay.invalid/tests/rp-browser.html');
    await page.waitForFunction(() => /^(PASS|FAIL)/.test(document.title));
    const title = await page.title();
    assert.match(title, /^PASS /);
    console.log('Chromium', title);
} finally {
    await browser.close();
}
