// RGB samples taken from the 576 × 324 lake stills. Storing them here lets the
// demo and the shared tool agree without decoding pixels on a visitor's device.
function sample(x: number, y: number, color: string) {
  return { x: x / 576, y: y / 324, color };
}

export const shotPalettes = [
  {
    src: '/astrid/journey/lake-01-wide.webp',
    samples: [
      sample(470, 155, '#2c3146'),
      sample(103, 137, '#73697f'),
      sample(159, 58, '#af8785'),
      sample(315, 102, '#fbcd99'),
      sample(261, 245, '#fff1b0'),
    ],
  },
  {
    src: '/astrid/journey/lake-04-wide.webp',
    samples: [
      sample(365, 145, '#131e21'),
      sample(111, 147, '#4e4b5c'),
      sample(483, 278, '#b18471'),
      sample(187, 86, '#f4a98e'),
      sample(235, 110, '#fdfece'),
    ],
  },
] as const;
