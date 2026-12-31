/**
 * The DOM a person would touch, and nothing else.
 *
 * Every screenshot step is a real click, keystroke or file choice on what the
 * panel rendered, so a shot can only show what the pack actually does with the
 * events a browser sends it. Nothing here reaches into React.
 */

/** The one element matching a selector, or a failure naming what was looked for. */
export function find(selector: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(selector);
  if (found === null) throw new Error(`nothing on screen matches ${selector}${showing()}`);
  return found;
}

/** The one element whose text starts with these words, or a failure naming the count. */
export function findText(selector: string, startsWith: string): HTMLElement {
  const found = [...document.querySelectorAll<HTMLElement>(selector)].filter((candidate) =>
    (candidate.textContent ?? '').trim().startsWith(startsWith),
  );
  if (found.length !== 1) {
    throw new Error(`expected one ${selector} reading “${startsWith}”, found ${found.length}${showing()}`);
  }
  return found[0]!;
}

/** Click, the way a pointer does: a real bubbling event on the element itself. */
export function click(target: HTMLElement | string): void {
  const node = typeof target === 'string' ? find(target) : target;
  node.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
}

/**
 * Type into a field. The value goes in through the field's own setter and is
 * announced with an `input` event, which is what React's value tracking watches.
 */
export function typeInto(target: HTMLElement | string, text: string): void {
  const node = typeof target === 'string' ? find(target) : target;
  const field = node as HTMLInputElement | HTMLTextAreaElement;
  const prototype =
    field.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
  if (setter === undefined) throw new Error(`${field.tagName} has no value setter to type through`);
  setter.call(field, text);
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Press a key where the focus is, or on a given element. */
export function press(
  key: string,
  options: { readonly target?: HTMLElement | string; readonly meta?: boolean } = {},
): void {
  const node =
    options.target === undefined
      ? ((document.activeElement as HTMLElement | null) ?? document.body)
      : typeof options.target === 'string'
        ? find(options.target)
        : options.target;
  node.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, metaKey: options.meta === true }),
  );
}

/**
 * Hand a file to a file input, as the picker does: the field carries the file and
 * announces a change. The file goes on through a real `DataTransfer`, so the field
 * also *shows* the name it was given — a file list written onto the element would
 * leave the field reading "No file chosen" while the panel already had the file.
 */
export function chooseFile(selector: string, name: string, contents: string): void {
  const input = find(selector) as HTMLInputElement;
  const file = new File([contents], name, { type: 'application/json' });
  const transfer = new DataTransfer();
  transfer.items.add(file);
  input.files = transfer.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

/** What is on screen, flattened and cut short, for a failure message. */
export function showing(): string {
  const words = (document.body.textContent ?? '').replace(/\s+/g, ' ').trim();
  return words === '' ? ' (nothing is rendered)' : ` — the panel reads: ${words.slice(0, 240)}`;
}

/** Wait for an element to appear, or fail saying what was on screen instead. */
export async function waitFor(selector: string, timeoutMs = 15_000): Promise<HTMLElement> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = document.querySelector<HTMLElement>(selector);
    if (found !== null) return found;
    if (Date.now() > deadline) throw new Error(`waited ${timeoutMs}ms for ${selector}${showing()}`);
    await settle(50);
  }
}

/**
 * Let everything the panel queued up — reads, saves, re-renders — finish.
 * (`Promise.withResolvers` is Node 22 and later; this checkout runs on Node 20.)
 */
export async function settle(milliseconds = 150): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, milliseconds));
}
