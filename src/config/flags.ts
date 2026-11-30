// Switches for things that exist in the code but are not shown in the demo build.

/**
 * "Upload a screenshot" on Pick your fund. Text recognition runs in the browser, so it works
 * offline from any server, but it can misread a busy screenshot, so it is off unless this is set.
 * Turn on with VITE_SHOW_SCREENSHOT_UPLOAD=true.
 */
export const SHOW_SCREENSHOT_UPLOAD = import.meta.env.VITE_SHOW_SCREENSHOT_UPLOAD === 'true'
