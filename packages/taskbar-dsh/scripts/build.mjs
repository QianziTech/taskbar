import { build } from 'esbuild';
await build({
  entryPoints: [
    'src/host.ts',
    'src/profile.ts',
    'src/query.ts',
    'src/dsh-compat.ts',
    'src/client/tasks/presentation.ts',
  ],
  outdir: 'dist',
  platform: 'node',
  format: 'esm',
  bundle: true,
  packages: 'external',
  target: 'node24',
});
await build({
  entryPoints: ['src/client.tsx'],
  outfile: 'dist/client.js',
  platform: 'browser',
  format: 'cjs',
  bundle: true,
  loader: { '.css': 'text' },
  external: [
    'react',
    'react/jsx-runtime',
    '@deepseek-ai/dsh-client-ui-primitives',
  ],
  target: 'es2022',
  banner: {
    js: 'window.__ModuleLoader__.load({id:"taskbar-dsh",factory:(require)=>{var module={exports:{}};var exports=module.exports;',
  },
  footer: { js: 'return module.exports;}});' },
});
