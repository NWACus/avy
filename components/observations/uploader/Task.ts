import {z} from 'zod';

import {simpleObservationFormSchema} from 'components/observations/ObservationFormData';
import {avalancheCenterIDSchema, mediaItemSchema, MediaUsage} from 'types/nationalAvalancheCenter';

const taskStatus = z.enum(['pending', 'paused', 'working', 'success', 'error']);
export type TaskStatus = z.infer<typeof taskStatus>;

const taskQueueEntrySchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('image'),
    id: z.string().uuid(),
    parentId: z.string().uuid(),
    avalancheId: z.number().optional(),
    attemptCount: z.number(),
    status: taskStatus.default('pending'),
    interrupted: z.boolean().optional(),
    imageFile: z.string().optional(),
    originalFileName: z.string().optional(),
    data: z.object({
      apiPrefix: z.string(),
      image: z.object({
        uri: z.string(),
        width: z.number(),
        height: z.number(),
        exif: z
          .object({
            Orientation: z.number().or(z.string()).optional(),
            DateTimeOriginal: z.string().optional(),
          })
          .optional()
          .nullable(),
      }),
      name: z.string(),
      title: z.string(),
      caption: z.string().optional(),
      center_id: avalancheCenterIDSchema,
      photoUsage: z.nativeEnum(MediaUsage),
    }),
  }),
  z.object({
    type: z.literal('observation'),
    id: z.string().uuid(),
    parentId: z.string().uuid().optional(),
    attemptCount: z.number(),
    status: taskStatus.default('pending'),
    interrupted: z.boolean().optional(),
    droppedImageCount: z.number().optional(),
    dedupeAttempts: z.number().optional(),
    data: z.object({
      formData: simpleObservationFormSchema,
      extraData: z.object({
        url: z.string().url(),
        center_id: avalancheCenterIDSchema,
        organization: avalancheCenterIDSchema.optional(),
        observer_type: z.literal('public'),
        media: z.array(mediaItemSchema),
      }),
    }),
  }),
]);
export type TaskQueueEntry = z.infer<typeof taskQueueEntrySchema>;

export type ObservationTask = Extract<TaskQueueEntry, {type: 'observation'}>;
export type ObservationTaskData = ObservationTask['data'];
export const isObservationTask = (entry: TaskQueueEntry): entry is ObservationTask => entry.type === 'observation';

export type ImageTask = Extract<TaskQueueEntry, {type: 'image'}>;
export type ImageTaskData = ImageTask['data'];
export const isImageTask = (entry: TaskQueueEntry): entry is ImageTask => entry.type === 'image';

export const taskQueueSchema = z.array(taskQueueEntrySchema);

const observationCompletionSchema = z.object({
  taskId: z.string(),
  centerId: avalancheCenterIDSchema,
  outcome: z.enum(['success', 'error', 'deduped']),
  serverObservationId: z.string().optional(),
  droppedImageCount: z.number(),
  completedAt: z.string(),
  locationName: z.string().optional(),
  isViewable: z.boolean().optional(),
});
export type ObservationCompletion = z.infer<typeof observationCompletionSchema>;

export const observationCompletionsSchema = z.array(observationCompletionSchema);
