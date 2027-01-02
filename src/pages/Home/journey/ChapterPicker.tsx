import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { X } from 'lucide-react';
import type { Section } from './JourneyContext';
import { chapterNames } from './journeyScript';

// In landscape the body copy sits beside the marks. Its first line can
// move vertically when the editor rotates or the subtitle changes.
function alignMarks(button: HTMLButtonElement, section: Section) {
  const page = button.closest('.astrid-public-site');
  const copy = page?.querySelector<HTMLElement>(
    section === 1 ? '.j-sheet .astrid-hero-subtitle' : '.j-chapter[data-present=true] .j-deck',
  );
  const sheet = copy?.closest('.j-sheet, .j-note');
  if (!copy || !sheet || section === 5 || typeof ResizeObserver === 'undefined') return;
  const align = () => {
    const box = copy.getBoundingClientRect();
    const area = sheet.getBoundingClientRect();
    if (!box.height || box.left - area.left < area.width * 0.3) {
      button.style.removeProperty('--marks-top');
      return;
    }
    const font = getComputedStyle(copy);
    const leading = (parseFloat(font.lineHeight) - parseFloat(font.fontSize) * 0.73) / 2 - 1;
    button.style.setProperty('--marks-top', box.top - area.top + leading + 'px');
  };
  const observer = new ResizeObserver(align);
  observer.observe(sheet);
  observer.observe(copy);
  // Both observed boxes get an initial notification before paint. Reading
  // here would also lay out the entire page during its first React commit.
  return () => {
    observer.disconnect();
    button.style.removeProperty('--marks-top');
  };
}

function positionMenu(dialog: HTMLDialogElement, button: HTMLButtonElement) {
  const frame = button.getBoundingClientRect();
  const width = dialog.offsetWidth;
  const height = dialog.offsetHeight;
  const above = frame.top >= height + 18 || frame.top >= innerHeight - frame.bottom;
  const left = Math.max(10, Math.min(innerWidth - width - 10, frame.right - width - 6));
  const top = Math.max(10, Math.min(innerHeight - height - 10, above ? frame.top - height - 8 : frame.bottom + 8));
  dialog.style.left = Math.round(left) + 'px';
  dialog.style.top = Math.round(top) + 'px';
  dialog.dataset.side = above ? 'above' : 'below';
  const pivot = Math.min(width - 16, Math.max(16, frame.left + frame.width / 2 - left));
  dialog.style.transformOrigin = pivot + 'px ' + (above ? 'bottom' : 'top');
}

export function ChapterPicker({
  section,
  onChoose,
}: {
  section: Section;
  onChoose: (destination: Section) => void;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDialogElement>(null);
  const closing = useRef<Animation>();
  const [openedAt, setOpenedAt] = useState<Section | null>(null);
  const open = openedAt === section;
  const show = () => setOpenedAt(section);

  useLayoutEffect(() => {
    if (trigger.current) return alignMarks(trigger.current, section);
  }, [section]);

  useLayoutEffect(() => {
    const dialog = menu.current;
    const button = trigger.current;
    if (!open || !dialog || !button) {
      setOpenedAt(null);
      return;
    }
    button.focus({ preventScroll: true });
    dialog.showModal();
    const position = () => {
      if (!button.offsetWidth) setOpenedAt(null);
      else positionMenu(dialog, button);
    };
    position();
    // Start the transition after measuring the untransformed dialog.
    void dialog.offsetWidth;
    dialog.setAttribute('data-shown', '');
    const current = dialog.querySelector<HTMLButtonElement>('[aria-current]');
    current?.focus({ preventScroll: true });
    current?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    const observer = new ResizeObserver(position);
    observer.observe(dialog);
    observer.observe(button);
    window.addEventListener('resize', position);
    return () => {
      window.removeEventListener('resize', position);
      observer.disconnect();
      closing.current = undefined;
      dialog.close();
    };
  }, [open]);

  function dismiss(destination = section) {
    const dialog = menu.current;
    if (!dialog?.hasAttribute('data-shown')) return;
    if (destination !== section) {
      dialog.setAttribute('data-selecting', '');
      dialog.querySelector('[value="' + destination + '"]')?.setAttribute('data-choice', '');
    }
    dialog.removeAttribute('data-shown');
    // Keep focus and taps inside the modal until the last frame. A section
    // change or an unmount cancels an outstanding choice.
    const finish = () => {
      if (!dialog.open || dialog !== menu.current || closing.current !== fade) return;
      closing.current = undefined;
      dialog.close();
      setOpenedAt(null);
      if (destination !== section) onChoose(destination);
    };
    const fade = dialog
      .getAnimations()
      .find((animation) => 'transitionProperty' in animation && animation.transitionProperty === 'opacity');
    closing.current = fade;
    if (fade) void fade.finished.then(finish, finish);
    else finish();
  }

  function navigate(event: KeyboardEvent<HTMLDialogElement>) {
    event.stopPropagation();
    const rows = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('nav button')];
    const index = rows.findIndex((row) => row === document.activeElement);
    const keys: Record<string, number> = {
      ArrowDown: (index + 1) % rows.length,
      ArrowUp: index <= 0 ? rows.length - 1 : index - 1,
      Home: 0,
      End: rows.length - 1,
    };
    if (Object.prototype.hasOwnProperty.call(keys, event.key)) {
      event.preventDefault();
      rows[keys[event.key]].focus();
    }
  }

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="j-chapter-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={`Chapters, ${section} of ${chapterNames.length}, ${chapterNames[section - 1]}. Jump to chapter`}
        onClick={show}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            event.stopPropagation();
            show();
          }
        }}
      >
        <span className="j-chapter-marks" aria-hidden="true">
          {chapterNames.map((name, index) => (
            <i key={name} data-status={index + 1 === section ? 'now' : index < section ? 'past' : 'future'} />
          ))}
        </span>
      </button>
      {open && (
        <dialog
          ref={menu}
          id={id}
          className="j-chapter-picker"
          role="dialog"
          aria-labelledby={id + '-title'}
          onKeyDown={navigate}
          onCancel={(event) => {
            event.preventDefault();
            dismiss();
          }}
          onClick={(event) => {
            if (event.target !== event.currentTarget) return;
            const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
            const { clientX: x, clientY: y } = event;
            if (x >= left && x <= right && y >= top && y <= bottom) return;
            const key = trigger.current?.getBoundingClientRect();
            if (closing.current && key && x >= key.left && x <= key.right && y >= key.top && y <= key.bottom) {
              // A second tap on the marks reverses the fade, including a pending jump.
              closing.current = undefined;
              const dialog = event.currentTarget;
              dialog.removeAttribute('data-selecting');
              dialog.querySelector('[data-choice]')?.removeAttribute('data-choice');
              dialog.setAttribute('data-shown', '');
              dialog.querySelector<HTMLButtonElement>('[aria-current]')?.focus({ preventScroll: true });
            } else dismiss();
          }}
        >
          <header>
            <span id={id + '-title'}>Jump to chapter</span>
            <button type="button" aria-label="Close chapters" onClick={() => dismiss()}>
              <X size={16} aria-hidden="true" />
            </button>
          </header>
          <nav aria-label="Go to chapter">
            {chapterNames.map((name, index) => {
              const stop = (index + 1) as Section;
              return (
                <button
                  key={name}
                  type="button"
                  value={stop}
                  aria-current={section === stop ? 'step' : undefined}
                  onClick={() => dismiss(stop)}
                >
                  <span>{String(stop).padStart(2, '0')}</span>
                  <img alt="" src={`/astrid/chapters/chapter-thumb-${stop}.png`} width="46" height="28" />
                  <span>{name}</span>
                </button>
              );
            })}
          </nav>
        </dialog>
      )}
    </>
  );
}
