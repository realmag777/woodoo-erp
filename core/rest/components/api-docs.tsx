// The REST API documentation page (DIRECTRICES 10.6, docs/design.md 11): server-rendered from the
// OpenAPI document (core/rest/docs-view.ts) — the rules, every endpoint, every model's fields.
// No script and no inline style, so it renders under the app's CSP; tables scroll inside their
// own box on narrow screens.
import Link from "next/link";

import { Wordmark } from "@/core/components/wordmark";
import { Alert } from "@/core/ui/alert";

import type { DocsView, TextRun } from "../docs-view";

export interface ApiDocsTexts {
  readonly appName: string;
  readonly title: string;
  readonly description: string;
  readonly notice: string;
  readonly openapi: string;
  readonly keys: string | null;
  readonly rules: string;
  readonly endpoints: string;
  readonly models: string;
  readonly method: string;
  readonly path: string;
  readonly summary: string;
  readonly field: string;
  readonly type: string;
  readonly required: string;
  readonly notes: string;
  readonly yes: string;
  readonly readOnly: string;
  readonly custom: string;
}

function Runs({ runs }: { runs: readonly TextRun[] }) {
  return runs.map((run, index) =>
    run.kind === "bold" ? (
      <strong key={index} className="font-semibold text-foreground">
        {run.text}
      </strong>
    ) : run.kind === "code" ? (
      <code key={index} className="rounded bg-muted px-1 py-0.5 font-mono text-xs text-foreground">
        {run.text}
      </code>
    ) : (
      <span key={index}>{run.text}</span>
    ),
  );
}

const th = "px-3 py-2 text-start font-medium text-muted-foreground";
const td = "px-3 py-2 align-top";

export function ApiDocs({ view, texts }: { view: DocsView; texts: ApiDocsTexts }) {
  return (
    <main id="content" className="mx-auto flex w-full max-w-[1100px] flex-col gap-8 px-4 py-8">
      <header className="flex flex-col gap-3">
        <Wordmark name={texts.appName} />
        <h1 className="text-2xl font-semibold tracking-[-0.01em]">{texts.title}</h1>
        <p className="text-sm text-muted-foreground">{texts.description}</p>
        <Alert>{texts.notice}</Alert>
        <p className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
          <a
            href="/api/v1/openapi.json"
            className="font-medium text-primary underline-offset-4 hover:underline"
          >
            {texts.openapi}
          </a>
          {texts.keys ? (
            <Link
              href="/settings/access-keys?type=rest"
              className="font-medium text-primary underline-offset-4 hover:underline"
            >
              {texts.keys}
            </Link>
          ) : null}
        </p>
      </header>

      <section aria-labelledby="rules" className="flex flex-col gap-3">
        <h2 id="rules" className="text-lg font-semibold">
          {texts.rules}
        </h2>
        {view.rules.map((runs, index) => (
          <p key={index} className="text-sm leading-6 text-muted-foreground">
            <Runs runs={runs} />
          </p>
        ))}
      </section>

      <section aria-labelledby="endpoints" className="flex flex-col gap-3">
        <h2 id="endpoints" className="text-lg font-semibold">
          {texts.endpoints}
        </h2>
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-sm">
            <thead className="border-b border-border bg-muted/50">
              <tr>
                <th scope="col" className={th}>
                  {texts.method}
                </th>
                <th scope="col" className={th}>
                  {texts.path}
                </th>
                <th scope="col" className={th}>
                  {texts.summary}
                </th>
              </tr>
            </thead>
            <tbody>
              {view.endpoints.map((endpoint) => (
                <tr
                  key={`${endpoint.method} ${endpoint.path}`}
                  className="border-b border-border last:border-0"
                >
                  <td className={`${td} font-mono text-xs font-semibold`}>{endpoint.method}</td>
                  <td className={`${td} font-mono text-xs break-all`}>/api/v1{endpoint.path}</td>
                  <td className={td}>{endpoint.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="models" className="flex flex-col gap-6">
        <h2 id="models" className="text-lg font-semibold">
          {texts.models}
        </h2>
        {view.models.map((model) => (
          <section
            key={model.subject}
            aria-labelledby={`model-${model.subject}`}
            className="flex flex-col gap-2"
          >
            <h3 id={`model-${model.subject}`} className="text-base font-semibold">
              {model.label}{" "}
              <code className="font-mono text-xs font-normal text-muted-foreground">
                /api/v1{model.path}
              </code>
            </h3>
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full text-sm">
                <thead className="border-b border-border bg-muted/50">
                  <tr>
                    <th scope="col" className={th}>
                      {texts.field}
                    </th>
                    <th scope="col" className={th}>
                      {texts.type}
                    </th>
                    <th scope="col" className={th}>
                      {texts.required}
                    </th>
                    <th scope="col" className={th}>
                      {texts.notes}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {model.fields.map((field) => (
                    <tr key={field.key} className="border-b border-border last:border-0">
                      <th scope="row" className={`${td} text-start font-mono text-xs font-medium`}>
                        {field.key}
                      </th>
                      <td className={`${td} font-mono text-xs`}>{field.type}</td>
                      <td className={td}>{field.required ? texts.yes : ""}</td>
                      <td className={`${td} text-muted-foreground`}>
                        {[
                          field.notes,
                          field.readOnly ? texts.readOnly : "",
                          field.custom ? texts.custom : "",
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ))}
      </section>
    </main>
  );
}
