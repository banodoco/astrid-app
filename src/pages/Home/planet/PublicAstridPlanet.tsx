import { planetAngle } from './planetTime';
import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { PublicAstridSkySceneSnapshot, PublicAstridSkySession } from '../publicAstridSkySession';
import type { PlanetCallbacks, PlanetEngineAPI } from './planetEngine';
import { hasSoftwareWebGLRenderer } from './planetRenderer';
import { colors, poses } from './mobilePlanetPreview';
import './PublicAstridPlanet.css';

// Bake /living-planet/index.html?embed&angle=-122&zoom=2.40&hour=16&v=15 at 1800×1600, DPR 1, transparent and uncropped.
const livingPlanetPoster = new URL('./living-planet-poster.png', import.meta.url).href;
const defaults = { zoom: 2.40, x: 0, y: 0 };
const sliders = [
  ['zoom', 'Zoom', .4, 3.6, .01],
  ['x', 'Left / right (X)', -500, 500, 1],
  ['y', 'Up / down (Y)', -400, 400, 1],
  ['angle', 'Orientation (°)', -180, 180, 1],
] as const;

const handoffCols = 104;
// The still can be the final image on a phone. Keep its detail independent
// of the deliberately coarse grid used during the desktop WebGL handoff.
const stillCols = 416;
const diffusion = [[64, 1.32, 12], [77, .96, 18], [90, .68, 24], [handoffCols, .48, 30]] as const;
const calm = [[stillCols, 0, 30]] as const;
const gridRows = (cols: number) => Math.round(cols * 8 / 9);

// Cropped RGBA rows of the ungraded 64×57 poster sample (row, x, bytes).
// Re-bake from the first grid before gradePoster when replacing the pose.
// An <img> alone cannot cover a cold network request or even its own decode.
const seedRows: [number, number, string][] = [
  [5, 50, 'XAAAAQ=='],
  [6, 50, 'zFYh7Q=='],
  [7, 48, 'YB8OFYlNRvN/Vz//v7aN7A=='],
  [8, 48, '23Y4/xsHDP//sleVWUMlODNJVOg='],
  [9, 48, 'GBwWTx0fMv8pGA70NzVC6QseJR4='],
  [10, 48, 'zJuHzFslFP9LNSz/JiMr4A=='],
  [11, 50, 'JBUKyA=='],
  [12, 49, 'Jyg1Vg8PIzLTf1EG'],
  [13, 48, 'gDURDIA7K4Klak6W'],
  [14, 48, '5XVg8KtcTf/qnm3/KAoCug=='],
  [15, 25, 'OyQteEctI46poSENJC0eibi3Mp0AAAAAAAAAAAAAAAAAAAAAAAAAAMCLRK7woDkYAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADIrHn/tphZ///pqf88O0fm'],
  [16, 23, 'QDwNDm92FiR2dSLjkIUP/0NFFv9KRhr/ZWog/42DBf8VGwQMbkcXHz4UBx0nJCz/AAAAAAAAAAAAAAAAIDcNG3l5IhpfbjYkfYkwKQAAAAAAAAAAAAAAAAAAAAAAAAAAVkUyoEpFOOnzwYXj/9iq3zxPQlU='],
  [17, 23, 'TEo3uhQmEf8/QyX/JC0P/0tPKP9MUg7/fHEl/2JmIP9JWDzqLi8h/4ZDPP8cEBSbAAAAAAAAAABiaCfKCiIA/xUfEf8MFQH/LTwq/w=='],
  [18, 20, 'nls3Olc6P8UySDD/Jz8z/xcgF/8hLxr/UVAj/0A+H/8vOjH/EiQY/1lZJv9uekL/NjcI/0kiHP8cHBr/EgMK/y0uH1sKFQ7VLjA2/yQeHfEfDQfIEgAABQ4dERpyJQs4'],
  [19, 20, 'SDcpzP+JSLsYIAL/Rkou/xMIAP8JEwP/LSgm/yUnF/8LGRv/EhgA/y42If9WTz3/QT0r/zQzJ/+kdzT/l2Mb/z9ENf//r1C9CwEADB8VKPwRGBk2Lz0i9TBAL/l6IRL8cC0PNQ=='],
  [20, 21, 'VicW/x4PFP82OkD/My4t/xMfAv8mKCz/NiIQ/zswOv8XFhX/KDkt/wAJAP8NHxT/IQwW/x4aDP81Mzv/UkUg/19cKep4fDuyHh8dnistAB8JCQDlHRMA/x8VCP8nHAOWGhsXOA=='],
  [21, 17, '+rdOLv/SSRMAAAAALTUlIzkwHTGDVhT/aVom/ysWCv9vVFD/Mx8t/zYvI/9EKTT/OB4X/wcEAP8YHxv/QDYn/y0kCP9RQDz/JCAX/zIuLP+FgUr/HTAf/yUnIekiLBMPLjknQQgADP8gGx//Hhgq/4hucxk='],
  [22, 16, '/99KO//fW/orJyPlPD5R1RYaHe8yKRX/NzwW/4RcOf9jSTH/Qh0L/7RBA/8/ISL/PSUd/0ksH/8XDwr/P0Am/wUAAP8jGgD/OjMZ/7J8Q/8cHwD/MT4u/woPAP8KGgf/FSQX10I/Mf8bFBX/LS4X/ywwMP+gdFvi'],
  [23, 15, 'hWIdMs6NVEc8Nkz1Oyw8/yotNv8yPS7/Mi8X/0E1Nf9DOS//FAwL/yYbKP/6xGf/dTIY/wAAAP9DQzP/GBEA/zs4H/8uLxn/Pjoo/yAjGv86Ign/MC4O/z82Nf9LQiP/RU8u/yUqLP8CEgj/SE4l/zMoGP8YKwD/g3Q5/1sxRVs='],
  [24, 15, '69SrcLWMV/8nOTf/LRYI/3ZvTv8qNUj/QVt7/xMcAv9IODz/Qzg//yIHAP92Ri3/NzAe/yQHDv9sQSb/SDY7/0MiJv8xNh7/Iy8d/wwPAP9MLyX/RT01/xMSCP8hICf/KDIl/zIyHf80LDX/Qjw7/zUoI/8uNi7/jHE4/2QtRP8='],
  [25, 15, 'hGFZphoTEP8dDgz/Vj9N/zhIUv9HUW//MzxR/0NAK/8dEAn/KB0X/xUQAP8xFBP/JAQQ/7R2P/9/VDn/vHFK/yYXDf8pMhH/Iy8V/yMeFP9hOir/MycH/xwmEv8hJTb/JSEJ/yEoGf9sZEb/Lhcm/yUaGf8FBgD/Yl8+/yIhKf+dZllM'],
  [26, 12, 'RU8pLSw3JYKhk0L/AgEA/zodAP+tYz7/OC0v/zM8Wf8pP1z/KyEd/ycjK/8LBgn/FgwA/ysUGf8xJBn/MBog/xgVAf8uIQf/Zm41/1BJQ/8tKRT/MT8U/048Jf8zNBz/GBQJ/y07PP8ACwD/LjEx/ycuK/8WHBj/Py4t/+26a//MpWv/JRIS/2ZBJP/igFWC'],
  [27, 12, 'MzEcwzcyLv8XDgD/QT0v/z44Mf+WbT7/SzMk/zVBRf88RF//QDlC/yMcHP8hHh7/Tjw4/xIMAP9AJjD/OSUB/z9CQ/8pJAf/EBMA/z05Mf9UUUP/KCsa/4R2Nf//yYb/SUwd/yQvFv8zJyr/FCoo/y40Nf83Jxz/Vj87/xsEAP+7lnP/d0EY/8a7cP//76YL'],
  [28, 13, 'NC81nkg4Lv82JBH/JRgX/1dIM/9KNEf/OkBM/0tOZP8mJi//FQ8U/ykfCv8kLiT/dWFH/xMRCv8ZExj/HwkV/yAYH/9ERCD/LjkI/xoVAP8RHQD/Mzcc//+/e/9DLA3/O0Mn/yAnMP8ADAD/BwAA/0Q0Kv8mKB//Tzgs/ykiFP9rVDP/1Zln/7+TZLbjejNT/9V6Yea7dIj//wAB'],
  [29, 14, 'fWQ6/4pOP/83MSD/STU1/xEQCv8qKTr/Hycy/0IxQP8WHRT/Fx4r/x8lLf83GBD/LCM0/x8TEv81NCP/LCcv/zc0K/83Hxv/Mh8t/wAFCf80Ihj/8rlY/1BFR/8jHyj/Kh8q/zQdHv8sIR//HRsX/yAgFP9OVUb/ZUxP/zAyLv82Lx3/EwQV/xsFCP8wFxPVYz4aj/mbPhJcAAAB'],
  [30, 14, 'Eg8f/zMrJ/8nJjb/Szg3/xoMI/8eIyr/Ehsl/yoZCv9ELTP/MBwd/zElHP8KEAD/HRsa/yINEf8ZDAr/BRIJ/z5DNf8iIyj/JjMf/x4YDv8tNTT/Lzgq/1FSMP+mfj//BgQL/4pcO/9QQT3/HyYc/3NaRv+7fEj/TkZU/5NtTP+7kDT/Gg8f/z4tOv8sDQj/e1JAL//ASRM='],
  [31, 13, 'Ni4S9WdJLf9AIxz/Ig4E/0k/Lv8kKCn/FC08/zRCTP87NiL/Fw8U/w0EGP9LOjj/Oy4y/xkdIv8/Pj//LB0d/x0YAP9TTjz/KiIi/xgcBv8cHg3/Kykf/yYzMv84Pi7/Hyoo/xgmAP8eKxr/lWc9/+W2Wv8lIC7/i25P/zEvPv+IX03/+bpz/xoPEP8GAAr/VTYw/w=='],
  [32, 13, 'QTo99SkmCP8/NDn/Nh8t/wAAAP8kKED/T1dv/0M0NP+rVzH/NRAO/2xTP//+eC//NygY/yQgFP8wMDf/BgkO/wUICv8TJSD/Oiwk/zFCJP8yMSH/KC44/z4tIP8zOEH/Fhwa/ywkKf8VDh3/LDQi/31pO/9gWC//qnlT/2hQKf87Jxn/NCtM/y4RG/8oFwr/GRQC/3VLNfTlhT3G'],
  [33, 14, 'LS8e/zYiFv8fCwD/IhYf/zstOv97aUP/MSce/2M+MP//wUX//8Bj/7FlIf+AUSP/FhEA/xwZDf8GDBL/NEUo/xkcD/8kHhb/V1Uv/xEXFv8YGwb/DhQn/zgoN/9IMzX/HQsV/yETIv8pFxn/gmNM/7mGa/+xgE7/nH8s/49uOP+mikj/SUUT/zgxKP9zXUX/aFUy/E4yFuI='],
  [34, 14, 'IBMo/xYUKv8FAQD/u3FK/1QlFv9IMDH/JzAh/zpBLv8nGR7/CwMA//93Qf//biH/KhYI/zknJ/8aFQz/EBwK/z5BIf8BGAD/TEce/0tFJf8TBRb/SzZE/zI2Nf87KR//IA0S/yoVD/8UBwr/Z0tN/3pSIP//uHj/6rFk/+aNMv+RhT7/UlEi/1xjKf+ZkEL/MzwH7A=='],
  [35, 14, 'OThM/zgwMv8pJSr/KAwT/yAfMv8sIDP/ISIV/x8mA/8fMyL/SzIS/1pBNf9RMg//QjI+/x4WBf8VFRH/FScV/wQZCf8PGhj/Lyok/xgnDf8MGQ3/Jykd/09NRP84Lir/Qysy/y4sJP8oGSv/N0Au/yEjBP+yfmD/9JNc//aiWf8RCQP/REok/zA0Ef8uPxr/MDEYbA=='],
  [36, 14, 'RjRL/w0SDf9HQUP/PDAr/y4eJ/8hIBP/JCAm/z1BGP81JiT/Ih8F/003Mf8yLSD/ISsm/xgoBP8qJy3/Ii82/zcxIv8VDhT/TVc5/0RAHv9KPjb/Njss/zg9Qv9LNkj/OTAs/yEjKP8LDwn/FQwE/0U8LP+ZZjj/kV5C/zY3CP9TRzz/U009/yUfB/8iIAuSOUk1cQ=='],
  [37, 14, 'LB8x/wQLEP84ODL/ExQL/0MtIf86LSn/QS4q/zQ1Nv8lKyb/MC41/wAMCP8dEgD/CgsA/y09I/8dDxn/Niwn/ykdJf+Vfi//MDQn/zI+Lv8IFQ//RD8//yIrKP8uJyX/Oi8g/y0XEf9KTDL/JhIa/4ZgSv9fPj3/Sj47/y8WJP9jRzb/Nzsi/ygeA/8ZJwMa'],
  [38, 14, 'SU5Y/xAhNv8jIBj/KyAJ/zUtLP8VDQT/LC40/zIwPf8qJDH/NjA//yIWJv8TCwn/JBof/yo0OP8gGx3/Jyw0/w0KFP8XHgj/Ix0E/zAxIv8dGQz/My8w/x0XFP8eGRP/FhUi/0IyKf8pIyv/DQIX/x0JDv8iFQL/ChcM/yMhEP8rPSX/NDAO/0YyOv9DJBQZ'],
  [39, 14, 'Iz9L/zQ4Pv9FMDn/EA0d/zElNf8uICD/PCYZ/zopK/8AAgD/Cw4c/yMXDf8YJAz/Ozcu/yMnKv8aGR3/GyEc/yUkFv8bLAz/KikK/0JBKP8eIQn/Njcb/zQxHf80KST/QzAw/zQiJP8kKiv/CgMI/xgLCf8WHRL/CAAK/zc5Rv8wQzj/NDQdbhkaGYw='],
  [40, 14, 'OUxk/zMmL/9cPTb/OjEp/yIUHf8pHBf/ISYj/wsBA/8HCBb/AgEA/yQVGf8uNjr/Jy8x/xcUAP8zOSL/ISIU/zI9L/86QiH/FQgA/yYrIP8MAAf/LDU3/zs1LP83LCn/NSs8/z42OP8LAQT/Ixcb/wsOI/8SDBD/ERsY/yApPf9FMx3/FxoZDA=='],
  [41, 15, 'Kis+0BoBAP8tFwz/RDob/0g+Wf8lIQ3/MS4b/ycnHP8TExT/GwkB/zs5IP8MGCD/LSUn/wMLCP8zKib/Rzsj/zouM/8pGRX/AAQM/wEAE/8TDiH/DQAA/wwEEf8aDQv/OiQl/wsAAf8KDAT/MzE6/004Ov8SCBT/MCY5/z8rII0='],
  [42, 16, 'GxMOSU84Kv9EOz//GAUC/zMmFf8UEA//LRwX/xoTGf8CBBH/Ny0g/zQ5Pv8QGhX/MS4u/yYrGP8YEwj/JyQy/x4MHf8wJhj/AAAR/xoRCv8xKkH/Kh83/yQjJf95Uiz/LhsZ/xUhGv86KjL/Rzku/wAGCv8uKy7/HxIYBg=='],
  [43, 16, 'EBMQKjYfEv8/Ih3/Qy04/wkAAP8pGAr/PSMI/xMFF/8mDhr/FwIK/yEjIP87LC7/KiIl/wUJB/8mJRP/MSwg/wgAD/8tMkb/BggL/zUiHv8bBgH/LzQy/wAAAP8/Kij/JSAe/ycRDv8zLyf/Pi45/zgmKP8wLSXVISEwHg=='],
  [44, 17, 'LSg0oYFaQ/8aFRb/Hw0A/y8lHP8TBRf/FA8Q/yURGP8hFiD/IAsC/yIWIv8VFBj/ISAS/wwDGP8PAAD/NSgg/wwVFf8AAAD/Jxw0/zAmKP8pFxP/DQAA/xoTGP8eDyb/Eh4W/0U2Pv8TAw7/KSEs/wAEC04='],
  [45, 18, 'SDQ5rzc1Ov8tJRf/KhgM/zgnNv8FBQn/OzlF/xgaLf8XEyD/EgMA/zomJv8uKSH/QDAz/yorK/8ACBL/KRwj/ycjL/8dIiD/HRgY/wAAAP8tHhb/AQAQ/zMkHv8UCw7/OTA5/zIiLv8EAgv/'],
  [46, 19, 'Ih8TERoWCEUMDB9qMBgi/wYAAP8HCQG9AgAN6C8pKv8oJC2qBgAF/zouMP8oHh//Ew4j/wACD/8sKS7/NSoy/zYkOP8iIh//AAEa/wAEDf8nGyf/QzdA/ystMf8bGBP/DBAJiRUTIBo='],
  [47, 28, 'HRsvskk0NnlKLTr/FxYcWSMbKf8cDiL/HxMP/xMeLv8uLzH/Cwoj/yQgOP8tJy//AAAE/wEHGvM7MjyV'],
  [48, 30, 'KxwYRQAAAAAaDB00FRkk6SkhJ0oAAAT/DRQa/xgdHv8cEyz/KyUq/yogNEIHCgIp'],
  [49, 36, 'AAAAQxolN8cEBxKZ'],
];
function paintSeed(canvas: HTMLCanvasElement, sky: PublicAstridSkySceneSnapshot) {
  const pen = canvas.getContext('2d', { willReadFrequently: true });
  if (!pen) return;
  canvas.width = 64;
  canvas.height = 57;
  const image = pen.createImageData(64, 57);
  for (const [row, x, encoded] of seedRows) {
    const bytes = atob(encoded);
    let offset = (64 * row + x) * 4;
    for (let i = 0; i < bytes.length; i++) image.data[offset++] = bytes.charCodeAt(i);
  }
  gradePoster(image, sky, diffusion[0][1], diffusion[0][2]);
  pen.putImageData(image, 0, 0);
}

// Keep the incoming view-transition snapshot on the visitor's meridian.
// The full poster is always at 16:00, up to half a turn from the live view.
function paintMobilePreview(canvas: HTMLCanvasElement, sky: PublicAstridSkySceneSnapshot) {
  const pen = canvas.getContext('2d');
  if (!pen) return;
  canvas.width = 36;
  canvas.height = 32;
  const image = pen.createImageData(36, 32);
  const packed = atob(poses[Math.round(sky.hours * 2) % poses.length]);
  for (let i = 0; i < packed.length * 2; i++) {
    const color = colors[(packed.charCodeAt(i >> 1) >> (4 * (i % 2))) & 15];
    if (!color) continue;
    const offset = ((Math.floor(i / 24) + 3) * 36 + (i % 24) + 6) * 4;
    image.data[offset] = color >> 16;
    image.data[offset + 1] = (color >> 8) & 255;
    image.data[offset + 2] = color & 255;
    image.data[offset + 3] = 255;
  }
  gradePoster(image, sky, 0, 0);
  pen.putImageData(image, 0, 0);
}

let poster: HTMLCanvasElement | undefined;
let decoding: Promise<HTMLCanvasElement> | undefined;
function decodePoster(image: HTMLImageElement) {
  // Reuse the fallback image's same-origin request. A separate fetch can
  // download it twice on mobile, competing with the 3D mesh.
  if (decoding) return decoding;
  const ready = typeof image.decode === 'function'
    ? image.decode()
    : new Promise<void>((resolve, reject) => {
        const finish = () => {
          image.removeEventListener('load', finish);
          image.removeEventListener('error', finish);
          if (image.naturalWidth) resolve();
          else reject(new Error('Planet poster unavailable'));
        };
        if (image.complete) finish();
        else {
          image.addEventListener('load', finish);
          image.addEventListener('error', finish);
        }
      });
  return decoding = ready.then(() => {
    const sample = document.createElement('canvas');
    sample.width = stillCols;
    sample.height = gridRows(stillCols);
    const pen = sample.getContext('2d');
    if (!pen) throw new Error('Unable to sample the planet poster');
    pen.imageSmoothingQuality = 'high';
    pen.drawImage(image, 0, 0, sample.width, sample.height);
    return poster = sample;
  }).finally(() => { decoding = undefined; });
}

function gradePoster({ data: pixels, width }: ImageData, { hours, darkness, times }: PublicAstridSkySceneSnapshot,
  noise: number, step: number) {
  // The session supplies local solar times rather than fixed dawn/dusk weights.
  const horizon = (hour: number) => Math.max(0, 1 - Math.abs((hours - hour + 36) % 24 - 12) / 1.5);
  const dawn = horizon(times.sunrise);
  const dusk = horizon(times.sunset);
  const glow = Math.max(dawn, dusk);
  for (let i = 0; i < pixels.length; i += 4) {
    const alpha = pixels[i + 3];
    if (!alpha) continue;
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    // Protect bright amber lights, not the entire red channel of the terrain.
    const ember = Math.max(0, Math.min(1, (r - 150) / 70, (r - b) / 90, (g - b) / 42));
    const shade = darkness * (1 - ember);
    const light = (r + 2 * g + b) / 1020;
    // Match renderer.js blockNoise exactly, including the top-left cell origin.
    const cell = i / 4;
    let hash = cell % width + 1024 * Math.floor(cell / width) + 1048576 * step;
    hash = Math.imul(hash ^ (hash >>> 16), 0x7feb352d);
    hash = Math.imul(hash ^ (hash >>> 15), 0x846ca68b);
    const rgb = alpha > .04 * 255 ? hash ^ (hash >>> 16) : 0;
    const amplitude = alpha > .04 * 255 ? noise : 0;
    const grain = amplitude * ((rgb & 255) / 255 - .5);
    const red = amplitude * (((rgb >> 8) & 255) / 255 - .5) * 22;
    const blue = amplitude * (((rgb >> 16) & 255) / 255 - .5) * 26;
    pixels[i] = r * (1 - .64 * shade) + 16 * darkness * ember + glow * (52 * light - 9) + grain * 42 + red;
    pixels[i + 1] = g * (1 - .58 * shade) + 8 * darkness * ember + light * (6 * dusk - 6 * dawn) + grain * 42;
    pixels[i + 2] = b * (1 - .42 * shade) + glow * (18 - 50 * light) + grain * 42 + blue;
    pixels[i + 3] = alpha + grain * Math.min(alpha, 255 - alpha) * .7;
  }
}

export function PublicAstridPlanet({ live, active = true, session }: {
  live: boolean;
  active?: boolean;
  session: PublicAstridSkySession;
}) {
  // Keep the compact scene across orientation changes. It also runs on
  // software WebGL, where the full desktop simulation would block scrolling.
  const [mobile] = useState(() => window.matchMedia('(max-width: 960px), (pointer: coarse)').matches);
  const reduced = !live || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const [unavailable, setUnavailable] = useState(false);
  const supported = !unavailable && typeof WebGL2RenderingContext !== 'undefined' && (mobile || !hasSoftwareWebGLRenderer());
  const posterMode = mobile || !supported || reduced;
  // The compact scene is interactive even with reduced motion. In that
  // mode it only renders on demand, with no idle animation or momentum.
  const canRender = supported && (mobile || !reduced);

  const stageRef = useRef<HTMLDivElement>(null);
  const [engine, setEngine] = useState<PlanetEngineAPI | null>(null);
  const [inView, setInView] = useState(true);
  const [rendered, setRendered] = useState(false);
  const stackRef = useRef<HTMLDivElement>(null);
  const [boot, setBoot] = useState(mobile && active);
  // A Home↔Vision view transition marks <html> with `data-astrid-page-transition` and
  // clears it once the transition settles. Running the WebGL engine while that marker
  // is up (software-rendered CI especially) starves the main thread and strands the
  // marker, so only the heavy desktop engine waits for the transition.
  const [transitionSettled, setTransitionSettled] = useState(
    () => mobile || typeof document === 'undefined' || !document.documentElement.dataset.astridPageTransition);
  // Every later room switch begins with this planet already mounted, and Vision becomes
  // active inside the transition's own callback. Track the marker for as long as the
  // planet is mounted, so each transition holds the engine again rather than only the first.
  const [transitionLive, setTransitionLive] = useState(
    () => typeof document !== 'undefined' && !!document.documentElement.dataset.astridPageTransition);
  const [finished, setFinished] = useState(false);
  const [adjustments, setAdjustments] = useState<Partial<typeof defaults & { angle: number }>>({});
  const tuning = { ...defaults, angle: planetAngle(session.getSnapshot().hours), ...adjustments };
  const [showTuner] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.has('tune-planet') || params.get('tune') === '1';
  });
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState('');
  const config = `zoom=${tuning.zoom.toFixed(2)} x=${tuning.x}px y=${tuning.y}px angle=${tuning.angle}°`;
  const copyConfig = async () => {
    try {
      await navigator.clipboard.writeText(config);
      setCopied(config);
    } catch {
      setCopied('failed');
    }
  };

  const initialEntrance = useRef(true);
  useLayoutEffect(() => {
    const stack = stackRef.current;
    // The poster is also a renderer. Park its sky subscription with the
    // globe and sample the current hour before the first visible frame.
    if (!stack || !active || !inView || finished) return;
    const canvases = stack.querySelectorAll('canvas');
    if (mobile && canRender) {
      paintMobilePreview(canvases[0], session.getSnapshot());
      setBoot(true);
      return;
    }
    if (!poster) {
      paintSeed(canvases[0], session.getSnapshot());
      if (canvases[0].getContext('2d')) stack.dataset.painted = '';
    }
    let disposed = false;
    let frame = 0;
    let unsubscribe: (() => void) | undefined;
    // Give the initial grid a paint before starting the renderer.
    if (canRender) {
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => setBoot(true));
      });
    }
    const show = (sample: HTMLCanvasElement) => {
      if (disposed) return;
      const layers = posterMode ? calm : diffusion;
      const sky = session.getSnapshot();
      const paint = (snapshot: PublicAstridSkySceneSnapshot) => {
        layers.forEach(([cols, noise, step], index) => {
          const canvas = canvases[index];
          const pen = canvas.getContext('2d', { willReadFrequently: true });
          if (!pen) return;
          canvas.width = cols;
          canvas.height = gridRows(cols);
          pen.drawImage(sample, 0, 0, canvas.width, canvas.height);
          const image = pen.getImageData(0, 0, canvas.width, canvas.height);
          gradePoster(image, snapshot, noise, step);
          pen.putImageData(image, 0, 0);
        });
      };
      paint(sky);
      if (Array.from(canvases).every(canvas => canvas.getContext('2d'))) {
        stack.dataset.painted = '';
        if (initialEntrance.current) stack.dataset.armed = '';
      }
      let previous = sky;
      unsubscribe = session.subscribe(() => {
        const next = session.getSnapshot();
        if (next.hours === previous.hours && next.times.sunrise === previous.times.sunrise &&
            next.times.sunset === previous.times.sunset) return;
        previous = next;
        paint(next);
      });
    };
    if (poster) show(poster);
    else {
      const image = stack.querySelector('img');
      if (image) void decodePoster(image).then(show, () => {
        if (!disposed && image.naturalWidth) {
          delete stack.dataset.painted;
          canvases[0].width = 0;
        }
      });
    }
    return () => {
      disposed = true;
      delete stack.dataset.armed;
      unsubscribe?.();
      cancelAnimationFrame(frame);
    };
  }, [active, inView, canRender, finished, mobile, posterMode, session]);

  useLayoutEffect(() => {
    const stack = stackRef.current;
    if (!rendered) {
      if (!initialEntrance.current && stack) delete stack.dataset.armed;
      setFinished(false);
      return;
    }
    if (!stack || !engine) return;
    initialEntrance.current = false;
    const layers = stack.getAnimations({ subtree: true });
    const timeline = layers[0];
    const remaining = timeline
      ? Number(timeline.effect?.getComputedTiming().endTime) - Number(timeline.currentTime)
      : 0;
    // On cache hits accelerate to the same 104-column grid as the first live frame.
    if (remaining > 350) {
      for (const layer of layers) layer.updatePlaybackRate(remaining / 350);
    }
    const fade = stack.animate([{ opacity: 1 }, { opacity: 0 }], {
      delay: Math.min(350, remaining), duration: reduced ? 0 : 280, easing: 'ease-in-out', fill: 'forwards',
    });
    fade.onfinish = () => {
      engine.finishDenoise();
      setFinished(true);
    };
    return () => {
      fade.onfinish = null;
      fade.cancel();
    };
  }, [engine, reduced, rendered]);

  useLayoutEffect(() => {
    const field = stageRef.current?.parentElement;
    if (!active || !field || typeof IntersectionObserver === 'undefined') return;
    const rect = field.getBoundingClientRect();
    setInView(rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight &&
      rect.right > 0 && rect.left < window.innerWidth);
    const observer = new IntersectionObserver(entries => {
      setInView(entries[entries.length - 1].isIntersecting);
    });
    observer.observe(field);
    return () => observer.disconnect();
  }, [active]);

  useEffect(() => {
    if (transitionSettled || !active || !inView) return;
    const root = document.documentElement;
    if (!root.dataset.astridPageTransition) { setTransitionSettled(true); return; }
    const observer = new MutationObserver(() => {
      if (root.dataset.astridPageTransition) return;
      observer.disconnect();
      setTransitionSettled(true);
    });
    observer.observe(root, { attributes: true, attributeFilter: ['data-astrid-page-transition'] });
    return () => observer.disconnect();
  }, [active, inView, transitionSettled]);

  useEffect(() => {
    const root = document.documentElement;
    const observer = new MutationObserver(() => setTransitionLive(!!root.dataset.astridPageTransition));
    observer.observe(root, { attributes: true, attributeFilter: ['data-astrid-page-transition'] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const stage = stageRef.current;
    if (!canRender || !boot || !transitionSettled || !stage) return;
    let mounted = true;
    let scene: PlanetEngineAPI | undefined;
    const unavailable = () => { if (mounted) setUnavailable(true); };
    const start = async () => {
      const callbacks: PlanetCallbacks = {
        onReady: () => setRendered(true),
        onLost: () => {
          initialEntrance.current = false;
          if (stackRef.current) delete stackRef.current.dataset.armed;
          flushSync(() => {
            setFinished(false);
            setRendered(false);
          });
        },
        onTimeChange: session.setManualHours,
      };
      if (mobile) {
        const { initMobilePlanet } = await import('./mobilePlanet');
        if (!mounted) return;
        scene = initMobilePlanet(stage, callbacks, session.getSnapshot(), !reduced, unavailable);
      } else {
        const { initPlanetEngine } = await import('./planetEngine');
        if (!mounted) return;
        scene = initPlanetEngine(stage, callbacks, session.getSnapshot());
      }
      setEngine(scene);
    };
    void start().catch(unavailable);
    return () => {
      mounted = false;
      scene?.dispose();
      setEngine(null);
      setRendered(false);
      setFinished(false);
    };
  }, [boot, canRender, mobile, reduced, session, transitionSettled]);

  useLayoutEffect(() => {
    // A transition holds only the engine. Vision first mounts inside one with its
    // entrance still armed, and a paused embed reports `lost` itself.
    engine?.setPaused(!active || !inView || (!mobile && transitionLive));
    // The mobile canvas preserves its last frame. Keep that exact view for
    // scroll-back, modal dismissal and the next Home-to-Vision transition.
    if (!mobile && (!active || !inView)) {
      initialEntrance.current = false;
      if (stackRef.current) delete stackRef.current.dataset.armed;
      setRendered(false);
      setFinished(false);
    }
  }, [active, inView, transitionLive, engine, mobile]);

  useEffect(() => {
    if (!engine || !active || !inView || !rendered) return;
    const sync = () => engine.setTimeOfDay(session.getSnapshot());
    sync();
    return session.subscribe(sync);
  }, [active, inView, engine, rendered, session]);

  return (
    <div className="astrid-vision-planet" data-live={rendered || undefined}
      style={{
        '--tune-x': adjustments.x === undefined ? undefined : `${adjustments.x}px`,
        '--tune-y': adjustments.y === undefined ? undefined : `${adjustments.y}px`,
      } as CSSProperties}>
      <div className="planet-stage" ref={stageRef}>
        {(!finished || !rendered) && <div className="planet-denoise" ref={stackRef} aria-hidden="true"
          data-preview={mobile && canRender || undefined}>
            {(posterMode ? calm : diffusion).map(([cell]) => <canvas key={cell} />)}
            {!poster && !(mobile && canRender) && <img src={livingPlanetPoster} decoding="async" alt="" />}
          </div>}
      </div>
      {showTuner && rendered && engine && <div className="planet-tuner">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>Tune planet</button>
        {open && <section aria-label="Zoom & Orientation Tuner">
          <strong>Zoom &amp; Orientation</strong>
          {sliders.map(([key, label, min, max, step]) => (
            <label key={key}>{label}
              <input type="range" min={min} max={max} step={step} value={tuning[key]}
                onChange={event => {
                  const next = { ...tuning, [key]: event.currentTarget.valueAsNumber };
                  setAdjustments({ ...adjustments, [key]: next[key] });
                  setCopied('');
                  if (key === 'zoom' || key === 'angle') engine.tune(next.zoom, next.angle);
                }} />
            </label>
          ))}
          <output>{config}</output>
          <div>
            <button type="button" onClick={() => {
              setAdjustments({});
              setCopied('');
              engine.tune(defaults.zoom, planetAngle(session.getSnapshot().hours));
            }}>Reset</button>
            <button type="button" onClick={copyConfig}>
              {copied === config ? 'Copied' : copied === 'failed' ? 'Select text to copy' : 'Copy config'}
            </button>
          </div>
        </section>}
      </div>}
    </div>
  );
}
