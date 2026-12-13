import { defineConfig } from '@playwright/test';

// The e2e suite drives a real SillyTavern instance serving this extension, so
// it needs that instance's URL from the environment:
//
//   SILLYTAVERN_URL=http://localhost:8000 npm run test:e2e
//
// There is deliberately no default target: a coded-in address points at one
// author's machine and silently tests the wrong (or a dead) server everywhere
// else, so a missing SILLYTAVERN_URL fails fast — but at Playwright run time,
// in globalSetup (tests/e2e-global-setup.js), NOT here: this config is also
// loaded by knip/eslint outside e2e runs, where SILLYTAVERN_URL is legitimately
// unset and loading must never throw. Until globalSetup runs, baseURL is a
// dead placeholder port that no test can reach.
const SILLYTAVERN_URL = process.env.SILLYTAVERN_URL?.trim() || 'http://127.0.0.1:9';

export default defineConfig({
    globalSetup: './tests/e2e-global-setup.js',
    testDir: './tests',
    testMatch: '**/*.spec.js',
    timeout: 90000,       // vector queries + LLM calls can take a while
    expect: { timeout: 10000 },
    use: {
        baseURL: SILLYTAVERN_URL,
        // Headless by default; set PLAYWRIGHT_HEADED=1 to watch ST and
        // intervene (e.g. the interactive login/open-a-chat first run).
        headless: !process.env.PLAYWRIGHT_HEADED,
        viewport: { width: 1280, height: 900 },
        // Bypass HTTP cache on every navigation so code changes to VectFox JS files
        // are picked up on the next test run without manual hard-reload.
        launchOptions: {
            args: ['--disable-application-cache', '--disable-gpu-shader-disk-cache', '--disk-cache-size=1'],
        },
    },
    workers: 1,           // serial — tests share ST state
    reporter: [['list'], ['html', { outputFolder: 'playwright-report', open: 'never' }]],
});
