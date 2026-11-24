"use client";

// The changes of a custom field preview (docs/design.md 3.7, 13.1): per record, field, before →
// after, as the server described them. Shared by the add/edit dialog and the confirm dialog.
import { useTranslations } from "next-intl";

import type { CustomFieldPreviewView } from "../view-types";

type Ready = Extract<CustomFieldPreviewView, { status: "ready" }>;

export function ReviewDetails({ preview }: { preview: Ready }) {
  const t = useTranslations("customFields.review");
  return (
    <div className="flex flex-col gap-3">
      {preview.items.map((item, index) => (
        <section key={index} className="min-w-0 rounded-md border border-border">
          <h3 className="border-b border-border px-3 py-2 text-sm font-medium break-words">
            {item.title}
          </h3>
          {item.changes.length > 0 ? (
            <table className="w-full table-fixed text-sm">
              <thead className="sr-only">
                <tr>
                  <th scope="col">{t("field")}</th>
                  <th scope="col">{t("before")}</th>
                  <th scope="col">{t("after")}</th>
                </tr>
              </thead>
              <tbody>
                {item.changes.map((change, row) => (
                  <tr key={row} className="border-b border-border align-top last:border-b-0">
                    <th
                      scope="row"
                      className="w-1/3 px-3 py-2 text-start font-normal break-words text-muted-foreground"
                    >
                      {change.field}
                    </th>
                    <td className="px-3 py-2 break-words text-muted-foreground">
                      <span className="sr-only">{t("before")}: </span>
                      {change.before}
                    </td>
                    <td className="px-3 py-2 font-medium break-words">
                      <span aria-hidden="true" className="pe-2 text-muted-foreground">
                        →
                      </span>
                      <span className="sr-only">{t("after")}: </span>
                      {change.after}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </section>
      ))}
    </div>
  );
}
