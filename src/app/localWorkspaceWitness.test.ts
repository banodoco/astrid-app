import { afterEach, describe, expect, it } from 'vitest';
import {
  LOCAL_WORKSPACE_ENTRY_META_NAME,
  injectLocalWorkspaceEntryWitness,
  isLaunchedLocalWorkspace,
} from './localWorkspaceWitness';

const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html');
const witness = (content = '1', name = LOCAL_WORKSPACE_ENTRY_META_NAME) =>
  `<meta name="${name}" content="${content}">`;

afterEach(() => {
  document.head.querySelector(`meta[name="${LOCAL_WORKSPACE_ENTRY_META_NAME}"]`)?.remove();
});

describe('local workspace entry witness', () => {
  it('reads exactly the launcher serve-time meta, and nothing else', () => {
    expect(isLaunchedLocalWorkspace(parse(`<!doctype html><html><head>${witness()}</head><body></body></html>`))).toBe(true);
    expect(isLaunchedLocalWorkspace(parse('<!doctype html><html><head></head><body></body></html>'))).toBe(false);
    // A different content value or meta name is not the witness.
    expect(isLaunchedLocalWorkspace(parse(`<head>${witness('0')}</head>`))).toBe(false);
    expect(isLaunchedLocalWorkspace(parse(`<head>${witness('1', 'astrid-something-else')}</head>`))).toBe(false);
  });

  it('never claims a local workspace without a document to read', () => {
    expect(isLaunchedLocalWorkspace(undefined as unknown as Document)).toBe(false);
  });

  it('reads the witness from the served document by default', () => {
    expect(isLaunchedLocalWorkspace()).toBe(false);
    document.head.insertAdjacentHTML('beforeend', witness());
    expect(isLaunchedLocalWorkspace()).toBe(true);
  });

  it('injects the witness right after <head> and is idempotent', () => {
    const once = injectLocalWorkspaceEntryWitness('<!doctype html><html><head><title>t</title></head><body></body></html>');
    expect(once).toBe(`<!doctype html><html><head>${witness()}<title>t</title></head><body></body></html>`);
    expect(injectLocalWorkspaceEntryWitness(once)).toBe(once);
    // Head attributes and unusual case are preserved.
    expect(injectLocalWorkspaceEntryWitness('<html><HEAD class="x"></HEAD></html>'))
      .toBe(`<html><HEAD class="x">${witness()}</HEAD></html>`);
    // A document without a head still gets the witness.
    expect(injectLocalWorkspaceEntryWitness('<p>hi</p>')).toBe(`${witness()}<p>hi</p>`);
  });
});
