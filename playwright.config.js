import { defineConfig } from '@playwright/test';

// The e2e suite drives a real SillyTavern instance serving this extension, so
// it needs that instance's URL from the environment:
//
//   SILLYTAVERN_URL=http://localhost:8000 npm run test:e2e
//
// There is deliberately no default target: a coded-in address points at one
// author's machine and silently tests the wrong (or a dead) server everywhere
// else, so a missing SILLYTAVERN_URL fails fast here, at config load.
const SILLYTAVERN_URL = process.env.SILLYTAVERN_URL?.trim();
if (!SILLYTAVERN_URL) {
    throw new Error(
        'SILLYTAVERN_URL is not set: the VectFox e2e tests need a running SillyTavern instance serving VectFox. '
        + 'Set it for this run, e.g. SILLYTAVERN_URL=http://localhost:8000 npx playwright test',
    );
}

export default defineConfig({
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
