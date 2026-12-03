/** Names shared by the api (producer) and the worker (consumer). */
export const JOB_QUEUE = 'work';
export type JobName = 'push' | 'receipts' | 'rates' | 'cleanup' | 'reconcile';
