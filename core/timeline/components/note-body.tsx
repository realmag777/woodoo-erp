// A note's text as segments (DIRECTRICES 14.2): text nodes only — React escapes them — with
// http(s) links that open in a new tab without access to this page, and mentions marked. Never
// dangerouslySetInnerHTML: "<script>" and "**x**" show exactly as typed. Each link is isolated
// left to right (<bdi dir="ltr">), so the text around it can never change how it reads; bidi
// control characters are already removed from the segments (linkify.ts).
import type { NoteSegment } from "../types";

export function NoteBody({ segments }: { segments: readonly NoteSegment[] }) {
  return (
    <p className="text-sm break-words whitespace-pre-wrap">
      {segments.map((segment, index) => {
        if (segment.kind === "link") {
          return (
            <bdi key={index} dir="ltr">
              <a
                href={segment.href}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="text-primary underline underline-offset-2 hover:no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                {segment.text}
              </a>
            </bdi>
          );
        }
        if (segment.kind === "mention") {
          return (
            <span key={index} data-mention={segment.userId} className="font-medium text-primary">
              {segment.text}
            </span>
          );
        }
        return <span key={index}>{segment.text}</span>;
      })}
    </p>
  );
}
