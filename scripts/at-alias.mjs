/**
 * Make a checked-in lib module runnable under plain `node`, so it can be measured against the real
 * database rather than against a rewritten copy of itself.
 *
 * Two things Node does not do and TypeScript does. `tsconfig.json` maps `@/*` to `src/*`, which
 * Node knows nothing about; and the source imports extensionless (`./database.types`), which Node's
 * ESM resolver refuses. Both are fixed here rather than in the source, because a probe against an
 * edited copy measures the copy.
 */
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

function firstThatExists(hrefs) {
  return hrefs.find((href) => existsSync(fileURLToPath(href)));
}

export async function resolve(specifier, context, next) {
  const target = specifier.startsWith("@/")
    ? new URL(`../src/${specifier.slice(2)}`, import.meta.url).href
    : specifier.startsWith(".") && context.parentURL?.startsWith("file:")
      ? new URL(specifier, context.parentURL).href
      : null;

  if (target) {
    const found = firstThatExists([target, `${target}.ts`, `${target}.mts`, `${target}/index.ts`]);

    if (found) {
      return next(found, context);
    }
  }

  return next(specifier, context);
}
