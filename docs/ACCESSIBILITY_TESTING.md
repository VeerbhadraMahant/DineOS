# Accessibility testing

CI opens representative screens of the built app in Chromium and scans them with [axe](https://github.com/dequelabs/axe-core) against the WCAG 2.0, 2.1 and 2.2 A and AA rules. The scans cover the customer menu, dish options and cart, the kitchen board, the staff floor and table details, the admin tables and menu pages, and login.

These scans find only part of all accessibility problems. Still test UI changes with the keyboard and, where you can, with a screen reader.

## Run it locally

Install the test browser once:

```bash
npx playwright install chromium
```

Then:

```bash
npm run test:a11y
```

This builds the app and starts it on port 3100, with a small stand-in for Supabase on port 3101. No Supabase project, keys or `.env.local` are needed. The Supabase settings in your `.env.local` are ignored, and the test browser cannot reach anything outside your machine.

The build in `.next` then points at the stand-in, so run `npm run build` again before you use `npm start` for anything else.

## What fails the build

Any violation axe rates **serious** or **critical**. Lower ratings do not fail the build. All findings are attached to the test report, which CI uploads as `accessibility-report` when the job fails.

## Add a screen

Files are in `tests/a11y`:

1. Add the API responses the screen needs to `data.ts`. A request without one fails the test. Use invented data only.
2. In `screens.spec.ts`, open the screen, wait for content that proves it loaded, add its name to `SCREENS` in `policy.ts`, and call `check(page, 'screen-name')`. Call it again for each state worth checking, such as an open dialog.

## Exceptions

Fix the screen if you can. If you cannot fix it in the same pull request:

1. Open an issue that describes the problem and who it affects.
2. Add an entry to `exceptions.ts` with the rule, the screen, the exact element, the reason, and the issue link.
3. Point it out in the pull request, so that a maintainer reviews it.

An exception covers one element on one screen. Turning off a rule everywhere is not supported. When the problem is fixed, the check fails until the entry is removed.
