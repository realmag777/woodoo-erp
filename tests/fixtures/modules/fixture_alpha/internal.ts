// Internal to fixture_alpha: other modules may not import it (lint boundary test).
export function greet(name: string): string {
  return `hello ${name}`;
}
