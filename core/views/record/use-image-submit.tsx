"use client";

// The submit of an image upload form (the record image card, the company logo card): the chosen
// file is made small enough in the browser first (core/storage/prepare-image.ts), so an ordinary
// phone photo never reaches the Server Action's body limit (which would end in the error page).
// A file still too large is refused here, in the card, with the server's own message. React
// client code like the cards that use it: covered by the e2e suite.
import * as React from "react";

import { prepareImage, type ImageLimits, type PreparedRefusal } from "@/core/storage/prepare-image";

export interface ImageSubmit {
  readonly onSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
  /** Why the browser refused the last file (a new object each time, to focus the alert again). */
  readonly refusal: { readonly reason: PreparedRefusal } | null;
  /** True while the file is being made smaller. */
  readonly preparing: boolean;
}

export function useImageSubmit(
  field: string,
  limits: ImageLimits,
  dispatch: (formData: FormData) => void,
): ImageSubmit {
  const [refusal, setRefusal] = React.useState<ImageSubmit["refusal"]>(null);
  const [preparing, startPreparing] = React.useTransition();
  const { maxBytes, maxSide } = limits;

  const onSubmit = React.useCallback(
    (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const formData = new FormData(event.currentTarget);
      const file = formData.get(field);
      setRefusal(null);
      startPreparing(async () => {
        if (file instanceof File && file.size > 0) {
          const prepared = await prepareImage(file, { maxBytes, maxSide });
          if (!prepared.ok) {
            setRefusal({ reason: prepared.reason });
            return;
          }
          formData.set(field, prepared.file);
        }
        // After an await the update needs its own transition (React 19).
        React.startTransition(() => dispatch(formData));
      });
    },
    [field, maxBytes, maxSide, dispatch],
  );

  return { onSubmit, refusal, preparing };
}
