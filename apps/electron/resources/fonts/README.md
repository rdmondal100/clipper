# Caption fonts

Static Bold TTFs (SIL Open Font License), names must match `captionFont.file` in
`src/shared/languages.ts`:

| Language | Family | File |
|---|---|---|
| bn | Hind Siliguri | `HindSiliguri-Bold.ttf` |
| en | Montserrat | `Montserrat-ExtraBold.ttf` |
| hi | Hind | `Hind-Bold.ttf` |

Hind and Hind Siliguri come from Google Fonts (`google/fonts`), Montserrat's static TTF from its own
repository (Google Fonts only ships it as a variable font); pinned commits are in SPEC-170.
`OFL.txt` holds each family's licence file verbatim, one section per font. These are candidates:
the render test in SPEC-090 confirms them (conjuncts intact, Latin words in the same font).
