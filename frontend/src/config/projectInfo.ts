/**
 * Project identity and credits: the only place these names are written.
 * The intro, landing page, Team page, About section, footers and the PDF
 * report cover all read from here.
 */
import universityLogo from '../assets/kle-tech-logo.png';

export interface TeamMember {
  name: string;
  rollNo: string;
}

export interface ProjectInfo {
  title: string;
  subtitle: string;
  tagline: string;
  university: string;
  /** official university logo (white background; shown on a white plate in dark mode) */
  universityLogo: string;
  department: string;
  team: TeamMember[];
  guide: { name: string; designation: string; department: string; university: string };
  closing: [string, string];
}

export const projectInfo: ProjectInfo = {
  title: 'FEM Studio',
  subtitle: 'Advanced Structural Analysis',
  tagline: 'Engineering structures. Understanding every force.',
  university: 'KLE Technological University',
  universityLogo,
  department: 'Department of Mechanical Engineering',
  team: [
    { name: 'Shishir Prabhu', rollNo: '139' },
    { name: 'Pavankumar Pauskar', rollNo: '161' },
    { name: 'Bhimaji Kulkarni', rollNo: '134' },
  ],
  guide: {
    name: 'Krishnaraja',
    designation: 'Assistant Professor',
    department: 'Department of Mechanical Engineering',
    university: 'KLE Technological University',
  },
  closing: ['Engineered with precision.', 'Built through collaboration.'],
};

/** "Shishir Prabhu (139), …" for one-line credits. */
export const teamLine = () => projectInfo.team.map((m) => `${m.name} (Roll No. ${m.rollNo})`).join(' · ');
