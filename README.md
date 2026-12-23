# ClassFit

An unofficial schedule builder for Cleveland State University students. Pick your courses, set your rules, and see every schedule that fits. No login.

Not affiliated with or endorsed by Cleveland State University. Always confirm sections and seats in CampusNet before registering.

## How it works

- `site/` is the whole app: plain HTML, CSS and JavaScript, no build step.
- `scraper/fetch.mjs` copies the public guest class search on CampusNet into `site/data/`, one request per subject with a pause between requests.
- `.github/workflows/publish.yml` re-copies the data every hour and publishes the site with GitHub Pages. If a refresh fails, the last good copy stays up.

## Run it on your computer

```
node scraper/fetch.mjs
node serve.mjs
```

Then open http://localhost:4173.
