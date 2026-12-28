import { build } from 'vite';
import { resolveHostedDirectDoorQueryEnabled, resolveHostedRuntimeOrigin } from './hosted-build-origin.mjs';

process.env.VITE_RUNTIME_ORIGIN = resolveHostedRuntimeOrigin();
// `?door=` is only accepted by a build that was explicitly told a door port; the default build keeps it closed.
process.env.VITE_DIRECT_DOOR_QUERY_ENABLED = resolveHostedDirectDoorQueryEnabled();
process.env.VITE_WORKSPACE_RUNTIME_EXPECTED_ACTOR_ID = '';
process.env.VITE_WORKSPACE_RUNTIME_EXPECTED_REALM_ID = '';
process.env.VITE_WORKSPACE_RUNTIME_EXPECTED_INSTANCE_ID = '';

await build({ configFile: 'config/vite/vite.config.ts' });
