// Switches for things that exist in the code but are not shown in the demo build.

/**
 * "Upload a screenshot" on Pick your fund. Hidden everywhere, including Vercel previews, unless
 * VITE_SHOW_SCREENSHOT_UPLOAD=true. Text recognition runs in the browser and can misread a real
 * brokerage screenshot, so it stays off until the reading step is better.
 */
export const SHOW_SCREENSHOT_UPLOAD = import.meta.env.VITE_SHOW_SCREENSHOT_UPLOAD === 'true'
