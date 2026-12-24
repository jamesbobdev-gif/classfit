# ClassFit

An unofficial degree tracker and schedule builder for Cleveland State University students. Add what you have finished, see what you still need, and build a schedule from what is offered. No login.

Not affiliated with or endorsed by Cleveland State University. Always confirm sections and seats in CampusNet before registering.

## How it works

- `site/` is the whole app: plain HTML, CSS and JavaScript, no build step.
- `scraper/fetch.mjs` copies the public guest class search on CampusNet into `site/data/`, one request per subject with a pause between requests.
- `scraper/details.mjs` reads each undergraduate section once and adds credits, prerequisites and permission rules to `site/data/details.json`.
- `site/data/majors/` holds the requirements for each ready-made major, entered by hand from CSU's public degree maps. `index.json` lists every program; one with a `file` is ready.
- `site/choose.js` is "Choose my classes": it picks classes that count toward open requirements, whose listed prerequisites are met, and that fit together.
- `scraper/check-majors.mjs` and `scraper/test-choose.mjs` check the major files and the prerequisite reading. Publishing stops if either fails.
- `.github/workflows/publish.yml` re-copies the data every hour and publishes the site with GitHub Pages. If a refresh fails, the last good copy stays up.

## Run it on your computer

```
node scraper/fetch.mjs
node serve.mjs
```

Then open http://localhost:4173.
