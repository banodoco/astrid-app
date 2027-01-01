# First-paint fonts

The hero sentence uses Inter Regular. The scroll cue uses Departure Mono.
Both subsets fit under Vite’s 4 KiB inline limit so the initial stylesheet
can paint them before the editor and full font files load. Extra characters
still fall back to the full faces.

Regenerate from the repository root with FontTools and Brotli.

```sh
pyftsubset vendor/astrid-browser/remotion/public/fonts/Inter-Regular.woff2 \
  --flavor=woff2 --unicodes=U+0020,U+002C-002E,U+0041,U+0061-007A --no-hinting \
  --output-file=src/pages/Home/hero-fonts/Inter-Intro.woff2
pyftsubset public/fonts/departure-mono/DepartureMono-Regular.woff2 \
  --flavor=woff2 --unicodes=U+0020-007E,U+00A0,U+00A9,U+00B0,U+00B7,U+00D7,U+2010-2027,U+2032-2033,U+2039-203A,U+2190-2199,U+2212 \
  --output-file=src/pages/Home/hero-fonts/DepartureMono-Cue.woff2
```

Both fonts use the SIL Open Font License 1.1. See the [Inter license](../../../../public/fonts/inter/LICENSE)
and [Departure Mono license](../../../../public/fonts/departure-mono/LICENSE).

Home and Vision also use the existing Departure Mono subset at normal
size and three hinted Inter subsets. PublicAstridSky.css restricts these to
the ranges below. Other characters continue to use the complete faces.
Keep the ranges in sync when regenerating the files.

```sh
for face in Regular Medium Bold; do
  source="vendor/astrid-browser/remotion/public/fonts/Inter-$face.woff2"
  if [ "$face" = Medium ]; then source=public/fonts/inter/inter-latin-500-normal.woff2; fi
  pyftsubset "$source" --flavor=woff2 \
    --unicodes=U+0020-007E,U+00A0,U+00A9,U+00B0,U+00B7,U+00D7,U+2010-2027,U+2032-2033,U+2039-203A,U+2190-2199,U+2212 \
    --output-file="src/pages/Home/hero-fonts/Inter-$face-Public.woff2"
done
```
