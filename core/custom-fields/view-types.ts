// Shapes the Settings page of custom fields exchanges with its server actions (plain data, no
// server code): the page data, a definition change request, its preview and its result.
import type { CustomFieldOption, CustomFieldType, LocalizedText } from "./types";

/** What the add/edit dialog sends and shows (camelCase API of the service). */
export interface CustomFieldDraft {
  readonly type: CustomFieldType;
  readonly labels: LocalizedText;
  readonly help: LocalizedText;
  readonly required: boolean;
  readonly defaultValue: unknown;
  readonly options: readonly CustomFieldOption[];
  readonly showInList: boolean;
  readonly searchable: boolean;
}

export interface CustomFieldRowView {
  readonly id: string;
  readonly key: string;
  /** Label in the active language (default language as fallback). */
  readonly label: string;
  readonly typeLabel: string;
  readonly archived: boolean;
  /** Names of the languages without a label (shown as a warning, DIRECTRICES 11.4). */
  readonly missingLanguages: readonly string[];
  readonly draft: CustomFieldDraft;
}

export interface LanguageView {
  readonly code: string;
  /** The language in its own language ("español", "English"). */
  readonly name: string;
}

export interface CustomFieldsPageData {
  readonly models: readonly { readonly subject: string; readonly label: string }[];
  readonly subject: string;
  readonly modelLabel: string;
  readonly active: readonly CustomFieldRowView[];
  readonly archived: readonly CustomFieldRowView[];
  /** May hard-delete (admin, in person). */
  readonly canDelete: boolean;
  readonly languages: readonly LanguageView[];
  readonly defaultLanguage: string;
}

export type CustomFieldRequest =
  | {
      readonly action: "create";
      readonly subject: string;
      readonly key: string;
      readonly draft: CustomFieldDraft;
    }
  | { readonly action: "update"; readonly id: string; readonly draft: Partial<CustomFieldDraft> }
  | { readonly action: "archive" | "restore" | "delete"; readonly id: string }
  | { readonly action: "move"; readonly id: string; readonly direction: "up" | "down" };

export interface PreviewChangeView {
  readonly field: string;
  readonly before: string;
  readonly after: string;
}

export type CustomFieldPreviewView =
  | {
      readonly status: "ready";
      readonly token: string;
      readonly count: number;
      /** Records whose value a hard delete removes. */
      readonly valueCount: number;
      readonly items: readonly {
        readonly title: string;
        readonly changes: readonly PreviewChangeView[];
      }[];
    }
  | { readonly status: "nothing"; readonly message: string }
  | {
      readonly status: "error";
      readonly message: string;
      /** Localized messages by input name (`key`, `labels.es`, `options.0.value`…). */
      readonly fieldErrors?: Readonly<Record<string, readonly string[]>>;
    };

export type CustomFieldApplyView =
  | { readonly status: "applied"; readonly operationId: string; readonly message: string }
  | { readonly status: "error"; readonly message: string };
