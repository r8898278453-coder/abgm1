import {z} from 'zod';
export const EXECUTION_CHANNELS=['email','whatsapp','telegram','google','facebook','instagram','webhook'] as const;
export type ExecutionChannel=typeof EXECUTION_CHANNELS[number];
const version=z.string().regex(/^(0|[1-9][0-9]{0,19})$/).refine(v=>BigInt(v)<=18446744073709551615n);
const channels=z.array(z.enum(EXECUTION_CHANNELS)).max(EXECUTION_CHANNELS.length).refine(v=>new Set(v).size===v.length);
export const executionStopState=z.object({version,paused:z.boolean(),channels}).strict();
export const executionStopCommand=z.object({expectedVersion:version,paused:z.boolean(),channels}).strict();
export type ExecutionStopState=z.infer<typeof executionStopState>;
