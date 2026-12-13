# Next.js example

The free check page from korfezstudio.dev/check: a form, a results page with a score ring, category bars and findings, and an API route with rate limiting and a 10-minute cache.

1. `npm i @korfez/site-check`
2. Copy `app/` and `components/` into your App Router project (under `src/` if you use one). The page imports `@/components/SiteCheck`.
3. Optional: set `PAGESPEED_API_KEY` to add Google's mobile speed score. It makes checks slower (about 15–30 s).
4. Change the quote link, brand colours (CSS variables at the top of `SiteCheck.module.css`) and copy to suit you.
