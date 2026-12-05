# Aorila

Find your place.

This repository contains the public Aorila website. It is a static site — no build step, no server code, no database.

Live site: https://aorila.onrender.com

## Repository structure

```
index.html                 # Front page only: house logo and "Find your place."
news.html                  # News page
impact.html                # Impact page
ai.html                    # AI page
open-source.html           # Open Source page
homes.html                 # Homes page
communities.html           # Communities page
investing.html             # Investing page
careers.html               # Careers page
builder-fellowship.html    # Builder Fellowship page
investors.html             # Investors page
contact.html               # Contact page
assets/
  css/style.css            # All site styles (white background, black text)
  js/main.js               # Menu open/close and menu search filtering
  img/logo.svg             # Aorila house logo
README.md                  # This file
```

## Pages and sections

The front page is only the hero. Each menu item is its own page:

- Homes
- Communities
- Investing
- Impact
- News
- AI
- Open Source
- Careers
- Builder Fellowship
- Investors
- Contact

No Bitcoin section is included, by design.

## Running locally

Open `index.html` in a browser, or serve the repository root with any static file server. There is nothing to install and nothing to configure.

## Deployment

The site is deployed as a free Render static site:

- Repository: `atraly1/aorila`, branch `main`
- Publish directory: `./` (the repository root)
- Build command: none
- Live URL: https://aorila.onrender.com

Pushing to `main` updates the live site through Render's automatic deployment for this service.

## Changing content

- To change wording, edit the relevant section in `index.html`.
- To change styling, edit `assets/css/style.css` only.
- To change menu behaviour, edit `assets/js/main.js` only.
- To change the logo, replace `assets/img/logo.svg` and keep the same filename so both the header menu and the hero keep working.

Do not add placeholder listings, prices, addresses, or project claims that have not been confirmed. Sections that have nothing confirmed to publish say so plainly, rather than inventing content.
