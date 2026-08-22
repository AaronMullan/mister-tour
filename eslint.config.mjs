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
  ]),
]);

export default eslintConfig;
