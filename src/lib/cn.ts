/**
 * Join class names, dropping the falsy ones.
 *
 * Deliberately not `tailwind-merge`, and the primitives are built so that it is not needed: a
 * component's own base classes never set the properties a caller is likely to pass — width, flex
 * behaviour, margin — and anything that does vary between the artboards is a prop rather than
 * something to override. Two conflicting utilities in one class string resolve by their order in
 * the generated stylesheet, not in the string, so an override that looks like it works is a
 * coin toss. If a real case ever needs one, add the dependency then and mean it.
 */
export function cn(...classes: Array<string | false | null | undefined>) {
  return classes.filter(Boolean).join(" ");
}
