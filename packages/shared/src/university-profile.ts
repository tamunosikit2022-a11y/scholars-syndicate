import { z } from 'zod';

export const UNIPORT_ENGINEERING_DEPARTMENTS = [
  'chemical-engineering',
  'civil-and-environmental-engineering',
  'electrical-electronics-engineering',
  'mechanical-engineering',
  'mechatronics-engineering',
  'petroleum-and-gas-engineering',
] as const;

export const universityAcademicProfileSchema = z
  .object({
    universityId: z.literal('uniport').nullable(),
    facultyId: z.literal('engineering').nullable(),
    departmentId: z.enum(UNIPORT_ENGINEERING_DEPARTMENTS).nullable(),
    programmeOption: z.string().trim().max(120).nullable(),
    level: z.number().int().min(100).max(400).nullable(),
    // UniPort sessions are commonly written as 2025/26, while some catalogues
    // use the full 2025/2026 form. Accept both without choosing a current session.
    academicSession: z
      .string()
      .regex(/^\d{4}\/(?:\d{2}|\d{4})$/)
      .nullable(),
    semester: z.enum(['first', 'second']).nullable(),
    courseIds: z.array(z.string().trim().min(1).max(80)).max(30),
  })
  .superRefine((profile, context) => {
    if (new Set(profile.courseIds).size !== profile.courseIds.length) {
      context.addIssue({ code: 'custom', path: ['courseIds'], message: 'duplicate_course' });
    }
    if (profile.departmentId && (!profile.universityId || !profile.facultyId)) {
      context.addIssue({
        code: 'custom',
        path: ['departmentId'],
        message: 'incomplete_institution',
      });
    }
  });

export type UniversityAcademicProfile = z.infer<typeof universityAcademicProfileSchema>;

export const universityProfileResponseSchema = z.object({
  profile: universityAcademicProfileSchema.nullable(),
});

/** Saves the whole small setup profile atomically; the profile is still editable later. */
export const universityProfileRequestSchema = universityAcademicProfileSchema;
export type UniversityProfileResponse = z.infer<typeof universityProfileResponseSchema>;
