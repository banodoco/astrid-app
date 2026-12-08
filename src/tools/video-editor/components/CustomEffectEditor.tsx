import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@/shared/components/ui/button.tsx';
import { Input } from '@/shared/components/ui/input.tsx';
import { Textarea } from '@/shared/components/ui/textarea.tsx';
import { toast } from '@/shared/components/ui/toast.tsx';
import { useVideoEditorRuntime } from '@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx';
import { deleteDraftEffect, useDraftEffects, saveDraftEffect } from '@/tools/video-editor/effects/effect-store.ts';
import { getEffectPromptTemplate } from '@/tools/video-editor/effects/effectPromptTemplate.ts';
import { useEffects } from '@/tools/video-editor/hooks/useEffects.ts';
import type { CustomEffectEntry } from '@/tools/video-editor/types/index.ts';

interface CustomEffectEditorProps {
  category: CustomEffectEntry['category'];
  initialSlug?: string;
  onApply: (slug: string, category: NonNullable<CustomEffectEntry['category']>) => void;
}

type LegacyEffectRecord = {
  id: string;
  name?: string;
  slug: string;
  description?: string | null;
  code: string;
};

function loadLegacyEffect(_slug: string | undefined): LegacyEffectRecord | null {
  return null;
}

const TEMPLATE = `export default function Effect({ children, durationInFrames, effectFrames = 20, intensity = 0.5 }) {\n  const frame = useCurrentFrame();\n  const opacity = interpolate(frame, [0, effectFrames], [0, 1], { extrapolateRight: 'clamp' });\n\n  return (\n    <AbsoluteFill style={{ opacity }}>\n      {children}\n    </AbsoluteFill>\n  );\n}`;

export function CustomEffectEditor({ category, initialSlug, onApply }: CustomEffectEditorProps) {
  const { userId, project, provider } = useVideoEditorRuntime();
  const draftScope = { projectId: project.projectId, provider };
  const drafts = useDraftEffects(draftScope);
  const currentScope = useRef({ projectId: project.projectId, provider, initialSlug, epoch: 0 });
  if (currentScope.current.projectId !== project.projectId || currentScope.current.provider !== provider
    || currentScope.current.initialSlug !== initialSlug) {
    currentScope.current = { projectId: project.projectId, provider, initialSlug, epoch: currentScope.current.epoch + 1 };
  }
  const epoch = currentScope.current.epoch;
  const mounted = useRef(false);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const isCurrentScope = () => mounted.current && currentScope.current.epoch === epoch;
  const editedCode = useRef(false);
  const effects = useEffects(userId);
  // The legacy effect catalog is no longer exposed by the Astrid bridge. Draft
  // editing remains local; persisted catalog lookups are intentionally absent.
  const existingEffect = loadLegacyEffect(initialSlug);
  const [name, setName] = useState(existingEffect?.name ?? initialSlug ?? '');
  const [slug, setSlug] = useState(existingEffect?.slug ?? initialSlug ?? '');
  const [description, setDescription] = useState(existingEffect?.description ?? '');
  const [code, setCode] = useState(existingEffect?.code ?? TEMPLATE);

  useLayoutEffect(() => {
    editedCode.current = false;
    setCode(TEMPLATE);
  }, [project.projectId, provider, initialSlug]);

  useEffect(() => {
    if (!editedCode.current && initialSlug && Object.hasOwn(drafts, initialSlug)) {
      setCode(drafts[initialSlug]);
    }
  }, [drafts, initialSlug]);

  useEffect(() => {
    if (!existingEffect) {
      return;
    }

    setName(existingEffect.name ?? existingEffect.slug);
    setSlug(existingEffect.slug);
    setDescription(existingEffect.description ?? '');
    setCode(existingEffect.code);
  }, [existingEffect]);

  return (
    <div className="space-y-3 rounded-lg border border-border bg-card/70 p-3">
      <div className="space-y-2">
        <Input
          value={name}
          placeholder="Effect name"
          onChange={(event) => {
            const nextName = event.target.value;
            setName(nextName);
            if (!slug) {
              setSlug(nextName.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-'));
            }
          }}
        />
        <Input
          value={slug}
          placeholder="slug"
          onChange={(event) => setSlug(event.target.value.toLowerCase().trim().replace(/[^a-z0-9-]+/g, '-'))}
        />
        <Textarea
          value={description}
          placeholder="Describe what this effect should do"
          onChange={(event) => setDescription(event.target.value)}
          rows={2}
        />
      </div>
      <Textarea
        value={code}
        onChange={(event) => { editedCode.current = true; setCode(event.target.value); }}
        rows={12}
        className="font-mono text-xs"
      />
      <div className="rounded-md border border-border bg-background/50 p-2 text-[11px] text-muted-foreground whitespace-pre-wrap">
        {getEffectPromptTemplate(description || 'Create a tasteful animated effect.')}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={async () => {
            if (!slug) {
              toast({ title: 'Missing slug', description: 'Choose a slug before saving a draft.', variant: 'destructive' });
              return;
            }
            try {
              await saveDraftEffect(draftScope, slug, code);
              if (isCurrentScope()) toast.success('Draft effect saved');
            } catch (error) {
              if (isCurrentScope()) toast({ title: 'Draft not saved', description: String(error), variant: 'destructive' });
            }
          }}
        >
          Test Draft
        </Button>
        <Button
          type="button"
          size="sm"
          onClick={async () => {
            if (!name || !slug) {
              toast({ title: 'Missing fields', description: 'Name and slug are required.', variant: 'destructive' });
              return;
            }

            await effects.upsertEffect.mutateAsync({
              id: existingEffect?.id,
              name,
              slug,
              code,
              category: category ?? 'continuous',
              description: description || null,
            });
            try {
              await deleteDraftEffect(draftScope, slug);
            } catch (error) {
              if (isCurrentScope()) toast({ title: 'Effect saved; draft not cleared', description: String(error), variant: 'destructive' });
            }
            if (isCurrentScope()) {
              onApply(slug, category ?? 'continuous');
              toast.success('Effect saved');
            }
          }}
          disabled={effects.upsertEffect.isPending}
        >
          Save
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={async () => {
            try {
              if (slug) await deleteDraftEffect(draftScope, slug);
              if (isCurrentScope()) {
                editedCode.current = false;
                setCode(existingEffect?.code ?? TEMPLATE);
              }
            } catch (error) {
              if (isCurrentScope()) toast({ title: 'Draft not cleared', description: String(error), variant: 'destructive' });
            }
          }}
        >
          Discard
        </Button>
      </div>
    </div>
  );
}
