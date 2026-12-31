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
  --flavor=woff2 --unicodes=U+0020-007E \
  --output-file=src/pages/Home/hero-fonts/DepartureMono-Cue.woff2
```

Both fonts use the SIL Open Font License 1.1. See the [Inter license](../../../../public/fonts/inter/LICENSE)
and [Departure Mono license](../../../../public/fonts/departure-mono/LICENSE).
