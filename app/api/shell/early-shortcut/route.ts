// The shell's early Ctrl/Cmd+K script (core/shell/early-shortcut.ts) as a file: the shell loads it
// with the request's CSP nonce, as an async script React hoists into <head> — a script element
// inside the React tree would be refused by React on the client. Constant code, no data, the same
// for everyone: public, like the framework's own files.
import { EARLY_SHORTCUT_SCRIPT } from "@/core/shell/early-shortcut";

export function GET() {
  return new Response(EARLY_SHORTCUT_SCRIPT, {
    headers: {
      "Content-Type": "text/javascript; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
