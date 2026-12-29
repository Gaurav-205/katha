---
version: alpha
name: Thames & Hudson
description: Home page of an illustrated-book publisher.
colors:
  text: "#131313"
  background: "#ffffff"
  slate: "#43464e"
typography:
  body:
    fontFamily: "neue-haas-unica, sans-serif, sans-serif"
rounded: {}
spacing:
  xs: 4px
  sm: 8px
  md: 24px
  lg: 40px
  xl: 60px
components: {}
---

## Overview

A long page of alternating bands: rows of book covers on white, then a wide band pairing one photograph with a few centred words and one button [S2] [S3]. We read this page for rhythm only. Nothing from it is reused: no images, fonts, wording or logo.

## Colors

Observed: near-black text `#131313` (759 uses), white `#ffffff` (35) and slate `#43464e` (12) [S1]. Bands add muted tints: `rgb(245, 240, 237)`, `rgb(214, 211, 204)` and `rgb(137, 144, 134)` [S2].

## Typography

One sans family, `neue-haas-unica`, at weight 400, from 12 to 18px in the captured nodes [S1].

## Layout

Most used spacing: 4, 8, 24, 60 and 40px [S1]. Photo bands are about 480 to 544px high on a 7661px page [S2].

## Elevation & Depth

One shadow in the captured nodes [S1]. Depth comes from photographs.

## Shapes

No corner radii were captured [S1].

## Components

Not captured separately. See Coverage.

## Do's and Don'ts

Proposals for our own pages, not observations:

- Let the book be the picture. Show it large, with few words beside it.
- One button per band.
- Separate sections with a change of paper tint, not with boxes and lines.
- Keep our own warm paper colours and serif headings.

## Sources

- [S1] `export_design_tokens` — `https://www.thamesandhudson.com/` — `tokens.json`
- [S2] `analyze_page_structure` — `https://www.thamesandhudson.com/` — `structure.json`
- [S3] `capture_live_site` — screenshot viewed locally, not stored in this repository because it shows their photographs

## Coverage and limitations

One page, desktop width, default state, on 2026-12-29. Token capture stopped at 800 nodes. Mobile, hover, focus and dark mode were not observed.

## Unresolved details

Heading sizes, button measurements and responsive behaviour.
