// Switches for things that exist in the code but are not shown in the demo build.

/**
 * "Upload a screenshot" on Pick your fund. Text recognition runs in the browser, but it can
 * misread a busy screenshot, so it stays out of the production demo unless
 * VITE_SHOW_SCREENSHOT_UPLOAD=true. Vercel preview deployments (VITE_VERCEL_ENV=preview, set by
 * Vercel) always show it, so a branch can be tried on a phone before it ships.
 */
export const SHOW_SCREENSHOT_UPLOAD =
  import.meta.env.VITE_SHOW_SCREENSHOT_UPLOAD === 'true' || import.meta.env.VITE_VERCEL_ENV === 'preview'
