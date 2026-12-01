// What a browser form needs to know about a field: its definition with labels already in the
// active language, and whether it may be written. Plain data, so a server component can pass it
// to a client component.
import type { FieldDef } from "./types";

type Translated<D> = D extends { readonly options: readonly unknown[] }
  ? Omit<D, "label" | "help" | "options"> & {
      readonly options: readonly { readonly value: string; readonly label: string }[];
    }
  : Omit<D, "label" | "help">;

export type ClientField = Translated<FieldDef> & {
  readonly key: string;
  readonly label: string;
  readonly help?: string;
  readonly required: boolean;
  readonly writable: boolean;
  /** Options of a relation field (records the actor can read), id → title. */
  readonly relationOptions?: readonly {
    readonly value: string;
    readonly label: string;
    /** The record of the field's `narrowBy` relation the option belongs to. */
    readonly group?: string;
  }[];
  /** The relation has more options than the form loaded: its picker searches the server. */
  readonly relationMore?: boolean;
};
