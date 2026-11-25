// The models of the crm module.
import { activityModel } from "./activity";
import { contactModel } from "./contact";
import { dealModel } from "./deal";
import { stageModel } from "./stage";

export { ACTIVITY_SUBJECT, activityModel } from "./activity";
export { CONTACT_SUBJECT, contactModel } from "./contact";
export { DEAL_SUBJECT, dealModel } from "./deal";
export { isStageKind, STAGE_SUBJECT, stageKinds, stageModel, type StageKind } from "./stage";

export const crmModels = [contactModel, stageModel, dealModel, activityModel];
