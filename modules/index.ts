// The module list (DIRECTRICES 1.8): the only place a new module is added.
import type { ModuleManifest } from "@/core/modules";

import { crm } from "./crm/manifest";
import { inventory } from "./inventory/manifest";
import { invoicing } from "./invoicing/manifest";
import { sales } from "./sales/manifest";

export const modules: readonly ModuleManifest[] = [crm, inventory, sales, invoicing];
