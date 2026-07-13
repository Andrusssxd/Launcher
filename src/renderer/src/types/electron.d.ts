/* Window.api type is provided by interface merging in src/renderer/src/hooks/*.ts
   via `declare global { interface Window { api: ... } }`.

   This .d.ts file must not declare its own Window.api or it will conflict
   with the hook declarations. The hooks' merged type is the authoritative
   type for the renderer — keep it in sync with src/preload/index.ts. */
