// Data access layer (DIRECTRICES 2.7). All SQL goes through tagged templates (parameters) and
// tx(identifier) for identifiers — never string concatenation (14.2).
export { actorSchema, type Actor, type ActorKind } from "./actor";
export { closeDb, type Tx } from "./client";
export { isDbError, dbErrorCodes } from "./errors";
export { systemJobs, withActor, withAnonymous, withSystem, type SystemJob } from "./transaction";
