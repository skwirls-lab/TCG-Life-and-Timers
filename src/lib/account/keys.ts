/**
 * kv key: the uid of the account that the data on this device belongs to, set once its first
 * sign-in here is settled (merged, or replaced by the account's copy). Until then, and for any
 * other account, nothing on the device may be uploaded.
 */
export const LINKED_UID_KEY = "account:linkedUid";
