/** Source/review states describe the strength of evidence behind catalogue entries. */
export const CATALOGUE_REVIEW_STATES = [
  'institution_published',
  'handbook_transcribed',
  'student_reported',
  'department_confirmed',
] as const;

export type CatalogueReviewState = (typeof CATALOGUE_REVIEW_STATES)[number];

export interface CatalogueSource {
  title: string;
  url?: string;
}

export interface CatalogueCourse {
  id: string;
  code: string;
  title: string;
  /** null where the supplied source did not state a credit-unit value. */
  units: number | null;
}

export interface CatalogueCourseOffering {
  id: string;
  departmentId: string | null;
  programmeOption: string | null;
  level: number;
  semester: 'first' | 'second';
  academicSession: string | null;
  reviewState: CatalogueReviewState;
  sources: CatalogueSource[];
  courses: CatalogueCourse[];
}

export interface CatalogueDepartment {
  id: string;
  name: string;
  reviewState: CatalogueReviewState;
  sources: CatalogueSource[];
}

export interface CatalogueFaculty {
  id: string;
  name: string;
  reviewState: CatalogueReviewState;
  sources: CatalogueSource[];
  departments: CatalogueDepartment[];
  offeringsStatus: 'not_transcribed' | 'partially_transcribed';
}

export interface UniversityCatalogue {
  id: string;
  name: string;
  reviewState: CatalogueReviewState;
  sources: CatalogueSource[];
  faculties: CatalogueFaculty[];
  courseOfferings: CatalogueCourseOffering[];
}

const engineeringFacultySource: CatalogueSource = {
  title: 'University of Port Harcourt — Faculty of Engineering',
  url: 'https://www.uniport.edu.ng/faculty/faculty-of-engineering/',
};

const studentHandbookSource: CatalogueSource = {
  title: 'Student-provided UniPort handbook photos (received 2025)',
};

/**
 * Initial read-only reference data. Faculty and department names are from
 * UniPort's directory. Course offerings are either handbook transcriptions or
 * explicitly student-reported; none is presented as department-confirmed.
 */
export const uniportCatalogue: UniversityCatalogue = {
  id: 'uniport',
  name: 'University of Port Harcourt',
  reviewState: 'institution_published',
  sources: [engineeringFacultySource],
  faculties: [
    {
      id: 'engineering',
      name: 'Faculty of Engineering',
      reviewState: 'institution_published',
      sources: [engineeringFacultySource],
      offeringsStatus: 'partially_transcribed',
      departments: [
        {
          id: 'chemical-engineering',
          name: 'Chemical Engineering',
          reviewState: 'institution_published',
          sources: [engineeringFacultySource],
        },
        {
          id: 'civil-and-environmental-engineering',
          name: 'Civil and Environmental Engineering',
          reviewState: 'institution_published',
          sources: [engineeringFacultySource],
        },
        {
          id: 'electrical-electronics-engineering',
          name: 'Electrical/Electronics Engineering',
          reviewState: 'institution_published',
          sources: [engineeringFacultySource],
        },
        {
          id: 'mechanical-engineering',
          name: 'Mechanical Engineering',
          reviewState: 'institution_published',
          sources: [engineeringFacultySource],
        },
        {
          id: 'mechatronics-engineering',
          name: 'Mechatronics Engineering',
          reviewState: 'institution_published',
          sources: [engineeringFacultySource],
        },
        {
          id: 'petroleum-and-gas-engineering',
          name: 'Petroleum and Gas Engineering',
          reviewState: 'institution_published',
          sources: [engineeringFacultySource],
        },
      ],
    },
  ],
  courseOfferings: [
    {
      id: 'mechatronics-200-first-student-reported-2025',
      departmentId: 'mechatronics-engineering',
      programmeOption: 'Mechatronic option',
      level: 200,
      semester: 'first',
      academicSession: null,
      reviewState: 'student_reported',
      sources: [{ title: 'Student-reported current 200-level first-semester course list' }],
      courses: [
        {
          id: 'get-211-student-reported',
          code: 'GET 211',
          title: 'Engineering and Computer Programming',
          units: null,
        },
        {
          id: 'eng-210-student-reported',
          code: 'ENG 210',
          title: 'Basic Electrical Engineering',
          units: null,
        },
        {
          id: 'eng-201-student-reported',
          code: 'ENG 201',
          title: 'Engineering Mathematics 1',
          units: null,
        },
        {
          id: 'eng-203-student-reported',
          code: 'ENG 203',
          title: 'Engineering Mechanics',
          units: null,
        },
        {
          id: 'eng-204-student-reported',
          code: 'ENG 204',
          title: 'Engineering Materials',
          units: null,
        },
        {
          id: 'ges-211-student-reported',
          code: 'GES 211',
          title: 'Entrepreneurship and Business Innovation',
          units: null,
        },
        {
          id: 'phy-204-student-reported',
          code: 'PHY 204',
          title: 'Waves and Vibrations',
          units: null,
        },
      ],
    },
    {
      id: 'mechatronics-200-first-handbook-draft',
      departmentId: 'mechatronics-engineering',
      programmeOption: 'Mechatronic option',
      level: 200,
      semester: 'first',
      academicSession: null,
      reviewState: 'handbook_transcribed',
      sources: [studentHandbookSource],
      courses: [
        {
          id: 'eng-213-1',
          code: 'ENG 213.1',
          title: 'Computer Programming for Engineers',
          units: 2,
        },
        {
          id: 'phy-216-1',
          code: 'PHY 216.1',
          title: 'Vibration, Waves and Optics',
          units: 3,
        },
        {
          id: 'eng-201-1',
          code: 'ENG 201.1',
          title: 'Engineering Mathematics I',
          units: 3,
        },
        {
          id: 'eng-202-1',
          code: 'ENG 202.1',
          title: 'Engineering Mathematics II',
          units: 2,
        },
        {
          id: 'eng-203-1',
          code: 'ENG 203.1',
          title: 'Engineering Mechanics',
          units: 3,
        },
        {
          id: 'eng-204-1',
          code: 'ENG 204.1',
          title: 'Basic Engineering Materials',
          units: 2,
        },
        {
          id: 'eng-210-1',
          code: 'ENG 210.1',
          title: 'Basic Electrical Engineering',
          units: 3,
        },
        {
          id: 'mte-202-1',
          code: 'MTE 202.1',
          title: 'Introduction to Mechatronic Engineering',
          units: 3,
        },
      ],
    },
    {
      id: 'engineering-general-studies-200-first-handbook-draft',
      departmentId: null,
      programmeOption: null,
      level: 200,
      semester: 'first',
      academicSession: null,
      reviewState: 'handbook_transcribed',
      sources: [studentHandbookSource],
      courses: [
        {
          id: 'ges-211-1',
          code: 'GES 211.1',
          title: 'Entrepreneurship and Innovation (Business Innovation)',
          units: 2,
        },
      ],
    },
  ],
};
