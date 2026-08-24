import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Agent worktrees: a second checkout of this repo, which would otherwise be linted as part
    // of it. Not all of `.claude/` — a checked-in skill or settings file there is ours.
    ".claude/worktrees/**",
    // Scratch the Supabase CLI writes while the local stack runs. Gitignored, so CI never sees
    // it and only a machine that has run `supabase start` does — which is how it arrived:
    // CLI 2.115.0 began writing a minified `start-secrets/**/index.ts` here, eslint linted it as
    // source, and `npm run lint` failed with 182 `prefer-const` errors on single-letter names.
    // That fails the pre-push hook too, so it blocks the push rather than just the check.
    "supabase/.temp/**",
  ]),
]);

export default eslintConfig;
