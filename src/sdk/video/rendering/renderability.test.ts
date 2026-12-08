// @vitest-environment node
import path from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';

it('type-checks rendered only on the preview route and keeps the export status vocabulary', () => {
  const fileName = path.resolve('src/sdk/video/rendering/renderability-type-witness.ts');
  const source = `
    import type { RenderCapability, RenderCapabilityStatus, RenderRoute } from './renderability';
    const preview: RenderCapability = { route: 'preview', status: 'rendered', determinism: 'deterministic' };
    const statuses: RenderCapabilityStatus[] = ['supported', 'blocked', 'unknown'];
    const ordinary = (route: RenderRoute, status: RenderCapabilityStatus): RenderCapability =>
      ({ route, status, determinism: 'deterministic' });
    // @ts-expect-error rendered is not a general or export capability status
    const exportStatus: RenderCapabilityStatus = 'rendered';
    // @ts-expect-error browser export cannot claim rendered
    const browser: RenderCapability = { route: 'browser-export', status: 'rendered', determinism: 'deterministic' };
    // @ts-expect-error worker export cannot claim rendered
    const worker: RenderCapability = { route: 'worker-export', status: 'rendered', determinism: 'deterministic' };
    // @ts-expect-error sidecar export cannot claim rendered
    const sidecar: RenderCapability = { route: 'sidecar-export', status: 'rendered', determinism: 'deterministic' };
    // @ts-expect-error unrecognized previews stay outside the vocabulary
    const unknownPreview: RenderCapability = { route: 'preview', status: 'future-preview', determinism: 'deterministic' };
  `;
  const options: ts.CompilerOptions = {
    strict: true, noEmit: true, skipLibCheck: true, types: [],
    target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
  };
  const host = ts.createCompilerHost(options);
  const getSourceFile = host.getSourceFile.bind(host);
  host.getSourceFile = (name, languageVersion, onError, shouldCreateNewSourceFile) => name === fileName
    ? ts.createSourceFile(name, source, languageVersion, true)
    : getSourceFile(name, languageVersion, onError, shouldCreateNewSourceFile);
  const program = ts.createProgram([fileName], options, host);
  const diagnostics = ts.getPreEmitDiagnostics(program).map(diagnostic =>
    ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
  expect(diagnostics).toEqual([]);
});
