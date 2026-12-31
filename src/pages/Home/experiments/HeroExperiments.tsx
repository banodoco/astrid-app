import { useEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import {
  AppWindow, Check, ChevronDown, ChevronUp, Eye, Layers, Link2, MessageSquare,
  MousePointer2, PanelBottom, PanelTop, SlidersHorizontal,
} from 'lucide-react';
import type { PublicAstridAudience } from '../publicAstridMotion';
import { decode, defaultHero, encode, options, original, presetFor, presets, type Choice, type Settings, type Toggle } from './heroSettings';
import { useHeroTreatment } from './useHeroTreatment';
import './HeroExperiments.css';

function initialSettings() {
  const mix = new URLSearchParams(location.search).get('mix');
  // An explicitly empty mix is a link to Authentic.
  return mix === null ? defaultHero : decode(mix);
}

const tabs = [
  ['app', 'App', AppWindow], ['agent', 'Agent', MessageSquare],
  ['cards', 'Cards', Layers], ['interaction', 'Interaction', MousePointer2],
] as const;
// Keep previously shared timeline values stable.
const timelineLabels = { Labels: 'With names', Single: 'Thumbnail only', Thumbnails: 'Filmstrip', Both: 'Filmstrip + names' };
type Page = typeof tabs[number][0];

interface Props {
  root: RefObject<HTMLElement>;
  audience: PublicAstridAudience;
  onSwitch: (audience: PublicAstridAudience) => void;
  active: boolean;
}

export default function HeroExperiments({ root, audience, onSwitch, active }: Props) {
  const [mix, setMix] = useState(initialSettings);
  const [open, setOpen] = useState(true);
  const [top, setTop] = useState(false);
  const [group, setGroup] = useState<'product' | 'cards' | 'interaction'>('product');
  const [compare, setCompare] = useState(false);
  const [copied, setCopied] = useState(false);
  const [manualLink, setManualLink] = useState('');
  const panel = useRef<HTMLDivElement>(null);
  const page = group === 'product' ? audience : group;
  const preset = presetFor(mix);

  useHeroTreatment(root, active, audience, compare ? original : mix);
  useEffect(() => {
    setCopied(false);
    setManualLink('');
  }, [mix, audience]);

  useEffect(() => {
    if (!copied) return;
    const timeout = window.setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(timeout);
  }, [copied]);

  useEffect(() => {
    if (!active) return;
    const release = () => setCompare(false);
    function key(event: KeyboardEvent) {
      const key = event.key.toLowerCase();
      if (event.type === 'keyup') {
        if (key === 'o') release();
        return;
      }
      if (event.repeat || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      const target = event.target;
      if (key === 'escape' && target instanceof Element && panel.current?.contains(target)) {
        event.preventDefault();
        setOpen(false);
        release();
        return;
      }
      if (target instanceof Element && target.closest('input:not([type=range]), textarea, [contenteditable=true]')) return;
      if (target instanceof HTMLSelectElement && !panel.current?.contains(target)) return;
      if (key === 'o' || key === 'h') event.preventDefault();
      if (key === 'o') setCompare(true);
      if (key === 'h') setOpen(value => !value);
    }
    window.addEventListener('keydown', key);
    window.addEventListener('keyup', key);
    window.addEventListener('blur', release);
    return () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('keyup', key);
      window.removeEventListener('blur', release);
      release();
    };
  }, [active]);

  if (!active) return null;

  function selectPage(tab: Page) {
    if (tab === 'app' || tab === 'agent') {
      setGroup('product');
      if (tab !== audience) onSwitch(tab);
    } else setGroup(tab);
  }

  async function copyLink() {
    const url = new URL('/home', location.origin);
    url.searchParams.set('hero', 'experiments');
    url.searchParams.set('experience', audience);
    url.searchParams.set('mix', encode(mix));
    if (new URLSearchParams(location.search).get('type') === 'compare') {
      url.searchParams.set('type', 'compare');
      url.searchParams.set('panel', 'closed');
    }
    try {
      await navigator.clipboard.writeText(url.href);
      setCopied(true);
    } catch { setManualLink(url.href); }
  }

  function range(field: 'text' | 'chrome' | 'messageOpacity', label: string) {
    return (
      <label className="hx-field hx-range">
        <span>{label} <span className="hx-value">{mix[field]}%</span></span>
        <input type="range" min={0} max={100} aria-label={label} value={mix[field]}
          style={{ backgroundSize: mix[field] + '% 100%' }}
          onChange={event => setMix({ ...mix, [field]: event.currentTarget.valueAsNumber })} />
      </label>
    );
  }
  function select(field: Choice, label: string) {
    return (
      <label className="hx-field"><span>{label}</span>
        <span className="hx-select">
          <select aria-label={label} value={mix[field]} onChange={event => setMix({ ...mix, [field]: event.target.value })}>
            {options[field].map(item => <option key={item} value={item}>
              {field === 'timeline' ? timelineLabels[item as Settings['timeline']] : item}
            </option>)}
          </select>
          <ChevronDown size={14} />
        </span>
      </label>
    );
  }
  function toggle(field: Toggle | 'reveal', label: string) {
    const checked = field === 'reveal' ? mix.descriptions === 'On hover' : mix[field];
    const change = () => setMix(field === 'reveal'
      ? { ...mix, descriptions: checked ? 'Visible' : 'On hover' }
      : { ...mix, [field]: !checked });
    return (
      <button key={field} type="button" className="hx-field hx-switch" role="switch" aria-checked={checked} onClick={change}>
        <span>{label}</span>
        <span className="hx-track" aria-hidden="true"><i /></span>
      </button>
    );
  }

  return createPortal(
    <div data-hero-controls="" data-top={top} data-comparing={compare} data-panel={open}>
      {!open ? (
        <button type="button" className="hx-launch" title="Hero experiments (H)"
          aria-label="Show hero experiments" aria-keyshortcuts="H"
          onClick={() => setOpen(true)}><SlidersHorizontal /></button>
      ) : (
        <div className="hx-panel" ref={panel} role="dialog" aria-label="Hero experiments">
          <div className="hx-bar">
            <div className="hx-title"><SlidersHorizontal size={17} /> Hero experiments</div>
            <div className="hx-presets" role="group" aria-label="Presets">
              {Object.entries(presets).map(([name, value]) => (
                <button key={name} type="button" aria-pressed={preset === name} onClick={() => setMix(value)}>
                  {name}
                </button>
              ))}
            </div>
            <div className="hx-actions">
              <button type="button" className="hx-hold" title="Hold to compare with the original (O)" aria-keyshortcuts="O"
                aria-label="Hold for original" aria-pressed={compare}
                onPointerDown={event => {
                  if (event.button !== 0) return;
                  event.currentTarget.setPointerCapture(event.pointerId);
                  setCompare(true);
                }}
                onLostPointerCapture={() => setCompare(false)}
                onPointerUp={() => setCompare(false)} onPointerCancel={() => setCompare(false)}
                onContextMenu={event => event.preventDefault()}
                onKeyDown={event => { if ([' ', 'Enter'].includes(event.key)) setCompare(true); }}
                onKeyUp={() => setCompare(false)} onBlur={() => setCompare(false)}>
                <Eye size={16} /><span>Hold original</span> <kbd>O</kbd>
              </button>
              <button type="button" title={copied ? 'Copied' : 'Copy a link to this mix'} aria-label="Copy a link to this mix"
                onClick={copyLink}>{copied ? <Check /> : <Link2 />}</button>
              <button type="button" title={top ? 'Dock at bottom' : 'Dock at top'} aria-label={top ? 'Dock at bottom' : 'Dock at top'}
                onClick={() => setTop(!top)}>{top ? <PanelBottom /> : <PanelTop />}</button>
              <button type="button" title="Hide panel (H)" aria-label="Hide hero experiments" aria-keyshortcuts="H"
                onClick={() => setOpen(false)}>{top ? <ChevronUp /> : <ChevronDown />}<kbd>H</kbd></button>
            </div>
          </div>
          {manualLink && <input className="hx-manual-link" aria-label="Copy this link" readOnly autoFocus
            value={manualLink} onFocus={event => event.target.select()} />}
          <div className="hx-body">
            <div className="hx-tabs" role="group" aria-label="Experiment controls">
              {tabs.map(([id, name, Icon]) => (
                <button type="button" key={id} onClick={() => selectPage(id)} aria-pressed={page === id}>
                  <Icon />{name}
                </button>
              ))}
            </div>
            <div className="hx-fields" data-group={page}>
              {page === 'app' && <>
                {range('text', 'Text opacity')}{select('type', 'Text treatment')}
                {range('chrome', 'Chrome opacity')}{select('timeline', 'Timeline')}{toggle('inspector', 'Inspector')}
              </>}
              {page === 'agent' && <>
                {select('chat', 'Conversation')}{select('bubble', 'Bubble colour')}
                {select('messages', 'Message text')}{select('output', 'Output preview')}
                {range('messageOpacity', 'Text opacity')}
              </>}
              {page === 'cards' && <>
                {toggle('cards', 'All cards')}{toggle('illustrations', 'Illustrations')}
                {select('descriptions', 'Descriptions')}{toggle('lines', 'Connectors')}{select('background', 'Backgrounds')}
              </>}
              {page === 'interaction' && <>
                {toggle('restore', 'Restore full interface on hover')}
                {toggle('reveal', 'Reveal descriptions on hover')}
                {toggle('dim', 'Dim cards when using the product')}
              </>}
            </div>
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}
