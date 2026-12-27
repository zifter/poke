---
version: album-v1
name: Pokémon collection
colors:
  ground: "#f2f4f5"
  surface: "#ffffff"
  ink: "#22272b"
  muted: "#59636b"
  action: "#b72428"
  owned: "#27643d"
---

## Direction

A collector's digital album. At the owner's request the interface became more expressive: a light
collection summary, the Pokédex mark, persistent navigation with line icons, set logos from the
source catalog. Compactness and fast search are kept. Not a marketing landing page.

## Overall system

Light gray background, white surfaces; red is the primary action and the selected tab,
green is ownership. Links are blue. The system font works offline: body 15px,
metadata 11–13px, screen titles 20px, the collection value 14px next to the card count, the "Share" button on the right of the summary. Control radius
9px, tiles 10px, summary 14px, dialog 16px. Working width up to 880px.
Navigation of six labeled icons (labels 10px at widths up to 400px); the active one is marked with a red line and color.
All icons are inline SVG; no new dependencies or external fonts.

## Collection and catalog

The summary shows the real count and value; quick search is below it. Living dex details
expand. Collection list thumbnails are 46px; sets get a logo in a 72×54px area without cropping. If there is no logo or it fails to load, the set code is shown. Numbers are separated from names and right-aligned. Card grids stay full color;
ownership is a 3px border without a caption over the artwork. The price is on a separate line.

## Card and log

The compact card dialog stays, with a reserved 63:88 image, set
and Pokémon links, prices and a single-row variant radio selector. Add, −1 and binder
do not close the dialog. The log is a feed with time, a filter and expandable batches.
Tapping the image opens a full-screen viewer as a separate dialog on a dark neutral
backdrop (✕, Escape, swipe down, native zoom); the card dialog below stays open.
The "Basics" section is a text button in the header, a full-screen dialog with white entry cards,
72px example thumbnails and a bottom row of jumps; rarity symbols are black, silver, gold.

## Price history

One blue line (`--link`; green stays for ownership) with the last price and the change above it, the first and last dates and the price
range below. No grid, no fill, no expand step: the card chart is in the dialog above "Card details", the collection value is a white tile
under the summary, shown from the second point on. A touch or the arrow keys read any point.

## Recently added

A full-width home tile under "Sets" and "Binders" answers "how many cards did I just add" without a tap. The screen is a white
summary (total, new, extra copies, value), the cards of the latest addition as 52px thumbnails in two groups, then the history as
rows; nothing is collapsed. A history row opens the same summary with full card rows.

## Species value

Every Dex tile shows one amount under the name; the line above the grid says which one (typical card, dearest card or my cards), and
it follows the order chosen in the select. Above the cards of a species a white block shows the median large with the place among all
species, then the dearest card (a link), the count of expensive cards and the user's own cards as rows. Nothing is collapsed, and
there is no color coding of "good" and "bad" species.

## Wishlist

A "to buy" summary in a white tile, then sort chips and a list like the collection: thumbnail,
name, set code, price on the right and a "×" button. Ownership is a green "✓ Owned" caption. In the card dialog
the "To wishlist" button is to the left of "Close"; the on state is a green border and "✓".

## In transit

A calm blue (`--way`, background `--way-soft`), separate from the green "owned". The app shows orders from the spreadsheet but does
not create them. A blue block in the card dialog and in a list or scan row says "On the way: N" for this very card and "Same species
on the way: N" for other cards of the species, with set, number, variant and order; all rows are shown, nothing is collapsed. For a
card on the way the dialog has two buttons instead of one, "Separate card" (primary: it leaves the order open) and "From the parcel";
a checked list has one such choice above "Add checked", "Separate card" by default. "Wishlist / On the way · N" chips appear under the
Wishlist title only while there are orders. An order is a white tile: name, shop, "N on the way of M", date, total; next to them
"Copy" and a red "All received" (a second tap confirms); received orders go last. No marks on tiles or in the Dex.

## Dark theme

Colors are only `web/theme.css` tokens (the light palette is the values above, the dark one pairs the same tokens); a new color is
a new token in both palettes. Dark: background `#111315`, surfaces `#1b1e21`, text `#e4e7ea`, secondary `#a0a9b0`;
the primary action fill stays red (`#c8383d`, white text), red text and outlines are lighter (`--accent-fg #ff8a8d`),
ownership `#6cc28a`, calm blue `#86b4de`. No neon and no pure black; shadows deeper, borders a tone darker than the background.
The camera, the full-screen viewer and binder pages are dark in both themes. The mode is "Auto" (as the system), "Light",
"Dark" in settings; the theme is set before the first paint, `theme-color` is the theme's header background. Text contrast is WCAG AA in both.

## Accessibility

Visible focus, labeled navigation icons and aria-labels on settings/sync,
inline SVG, reduced motion, safe-area. No gradients, neon, external fonts or
decorative animations. Do not enlarge the image in the dialog at the cost of hidden actions.

The interface language (the browser language by default) is switched with chips in the first settings group; each language's label is in that language. Texts live only in the `web/i18n/<code>.js` dictionaries.

App icon: a white Pokédex mark on a solid red background, without a white outer margin. The mark is inside a circle of radius 32% of the canvas (maskable safe zone 40%). Sizes 180/192/512px; manifest any maskable.

## Collection gallery

For app design, use the local skill `.agents/skills/design-taste-frontend`
([Taste Skill](https://github.com/leonxlnx/taste-skill/tree/952435f63acece7d2fcb4b4d3c1786c1c43603e0/skills/taste-skill)).
The personal and public galleries use one grid. The main element is the card artwork;
the name and a short line with set, number, variant and quantity go below it.
Search is always visible. On a wide screen the filter panel is on the left; on a phone it expands above the grid. A row of the latest cards is under the quick search of the home page. When picking a selection, a tap marks an item; in the public gallery it opens the artwork.
