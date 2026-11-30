// One place for the product name, so a rename is a one-line change.
export const BRAND_NAME = 'Rally'
export const BRAND_TAGLINE = 'Know what you own.'

// Willingness-to-pay survey (insightfeed). The waitlist calls-to-action point
// here until the product exists; opens in a new tab because the survey page
// refuses to render inside a frame.
export const SURVEY_URL = 'https://insightfeed.com/feedlinks/ab0bbf36-09d4-4658-848a-11321d068235'

// The "Join the Waitlist" button on the landing page links here (opens in a new tab).
// Paste the waitlist form's URL below, or set VITE_WAITLIST_URL in Vercel to override it.
export const WAITLIST_URL = import.meta.env.VITE_WAITLIST_URL || 'https://insightfeed.com/feedlinks/fc07b346-d6a7-4891-9ee2-1fb83991a946'
