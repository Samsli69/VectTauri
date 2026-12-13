// Playwright globalSetup for the VectFox e2e suite: runs once, before any
// test, when Playwright actually runs the suite (knip/eslint only parse this
// file, they never execute it — see playwright.config.js for why the check
// lives here rather than at config load).
//
// The suite drives a real SillyTavern instance serving this extension, so
// SILLYTAVERN_URL must name it for this run:
//
//   SILLYTAVERN_URL=http://localhost:8000 npm run test:e2e
//
// There is deliberately no default target: a coded-in address points at one
// author's machine and silently tests the wrong (or a dead) server everywhere
// else, so a missing SILLYTAVERN_URL fails fast here instead.
export default async function globalSetup() {
    if (!process.env.SILLYTAVERN_URL?.trim()) {
        throw new Error(
            'SILLYTAVERN_URL is not set: the VectFox e2e tests need a running SillyTavern instance serving VectFox. '
            + 'Set it for this run, e.g. SILLYTAVERN_URL=http://localhost:8000 npx playwright test',
        );
    }
}
