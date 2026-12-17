// UG's teaching departments, and the letters their course codes start with (#70, decisions.md D30).
// Names: UG Info Brief, August 2025 (Public Affairs Directorate). UG publishes no table of code
// letters, so `codes` was worked out from the course titles in data/courses.json. Correct it here.
//   codes  listed for the department: its own first, then ones its school shares
//   old    letters it used before: kept for resits and distance students, out of the main list
//   also   other words students look for it by: programmes and short names
// Schools whose departments share one set of codes are one entry.

const AGRIC = ['AGRC'];
const ENG = ['SENG'];

export const DEPARTMENTS = [
  ['Physical and Mathematical Sciences', [
    { id: 'computer-science', name: 'Computer Science', codes: ['DCIT'], old: ['CSIT', 'CSCD'], also: 'Information Technology IT' },
    { id: 'chemistry', name: 'Chemistry', codes: ['CHEM'] },
    { id: 'earth-science', name: 'Earth Science', codes: ['EASC', 'GPHY'], also: 'Geology Geophysics' },
    { id: 'mathematics', name: 'Mathematics', codes: ['MATH'], also: 'Maths' },
    { id: 'physics', name: 'Physics', codes: ['PHYS'] },
    { id: 'statistics', name: 'Statistics and Actuarial Science', codes: ['STAT', 'ACTU'] },
  ]],
  ['Biological Sciences', [
    { id: 'animal-biology', name: 'Animal Biology and Conservation Science', codes: ['ABCS'], also: 'Zoology DABCS' },
    { id: 'biochemistry', name: 'Biochemistry, Cell and Molecular Biology', codes: ['BCMB'] },
    { id: 'marine-fisheries', name: 'Marine and Fisheries Sciences', codes: ['MASC', 'FISH', 'MAFS'], also: 'Oceanography' },
    { id: 'nutrition-food', name: 'Nutrition and Food Science', codes: ['NUTN', 'FOSC'] },
    { id: 'plant-biology', name: 'Plant and Environmental Biology', codes: ['PEBO'], also: 'Botany' },
  ]],
  ['Agriculture', [
    { id: 'agric-economics', name: 'Agricultural Economics and Agribusiness', codes: ['AGEC', ...AGRIC] },
    { id: 'agric-extension', name: 'Agricultural Extension', codes: ['AGEX', ...AGRIC] },
    { id: 'animal-science', name: 'Animal Science', codes: ['ANIM', ...AGRIC] },
    { id: 'crop-science', name: 'Crop Science', codes: ['CROP', ...AGRIC] },
    { id: 'consumer-sciences', name: 'Family and Consumer Sciences', codes: ['FCOS'], also: 'Home Science' },
    { id: 'soil-science', name: 'Soil Science', codes: ['SOIL', ...AGRIC] },
    { id: 'veterinary', name: 'School of Veterinary Medicine', codes: ['VBAS', 'VCLS', 'VPCS'] },
  ]],
  ['Engineering Sciences', [
    { id: 'agric-engineering', name: 'Agricultural Engineering', codes: ['AREN', ...ENG], old: ['FAEN'] },
    { id: 'biomedical-engineering', name: 'Biomedical Engineering', codes: ['BMEN', ...ENG], old: ['FAEN'] },
    { id: 'computer-engineering', name: 'Computer Engineering', codes: ['CPEN', ...ENG], old: ['FAEN'] },
    { id: 'food-engineering', name: 'Food Process Engineering', codes: ['FPEN', ...ENG], old: ['FAEN'] },
    { id: 'materials-engineering', name: 'Materials Science and Engineering', codes: ['MTEN', ...ENG], old: ['FAEN'] },
  ]],
  ['Business School', [
    { id: 'accounting', name: 'Accounting', codes: ['ACCT', 'UGBS'] },
    { id: 'finance', name: 'Finance', codes: ['FINC', 'UGBS'], also: 'Banking' },
    { id: 'health-services', name: 'Health Services Management', codes: ['HSMA', 'UGBS'], old: ['PAHS'] },
    { id: 'marketing', name: 'Marketing and Entrepreneurship', codes: ['MKTG', 'UGBS'] },
    { id: 'omis', name: 'Operations and Management Information Systems', codes: ['OMIS', 'UGBS'] },
    { id: 'human-resource', name: 'Organisation and Human Resource Management', codes: ['OHRM', 'UGBS'], also: 'HR' },
    { id: 'public-administration', name: 'Public Administration', codes: ['PADM', 'UGBS'], old: ['PAHS'] },
  ]],
  ['Law', [
    { id: 'law', name: 'School of Law', codes: ['FLAW'], also: 'LLB' },
  ]],
  ['Arts', [
    { id: 'archaeology', name: 'Archaeology and Heritage Studies', codes: ['ARCH'] },
    { id: 'history', name: 'History', codes: ['HIST'] },
    { id: 'philosophy-classics', name: 'Philosophy and Classics', codes: ['PHIL', 'CLAS', 'PHCL'] },
    { id: 'religions', name: 'Study of Religions', codes: ['SREL'] },
  ]],
  ['Languages', [
    { id: 'african-asian-languages', name: 'African and Asian Languages', codes: ['ARAB', 'CHIN', 'KISW', 'SWAH'], also: 'Arabic Chinese Kiswahili Swahili Modern Languages' },
    { id: 'english', name: 'English', codes: ['ENGL'] },
    { id: 'european-languages', name: 'European Languages', codes: ['RUSS', 'SPAN'], also: 'Russian Spanish Modern Languages' },
    { id: 'french', name: 'French', codes: ['FREN'] },
    { id: 'linguistics', name: 'Linguistics', codes: ['LNGS'], also: 'Twi Ewe Ga Dagbani' },
  ]],
  ['Social Sciences', [
    { id: 'economics', name: 'Economics', codes: ['ECON'] },
    { id: 'geography', name: 'Geography and Resource Development', codes: ['GEOG', 'GEOD'] },
    { id: 'political-science', name: 'Political Science', codes: ['POLI'] },
    { id: 'psychology', name: 'Psychology', codes: ['PSYC'] },
    { id: 'social-work', name: 'Social Work', codes: ['SOWK'] },
    { id: 'sociology', name: 'Sociology', codes: ['SOCI'] },
  ]],
  ['Performing Arts', [
    { id: 'dance', name: 'Dance Studies', codes: ['DANS'] },
    { id: 'music', name: 'Music', codes: ['MUSC'] },
    { id: 'theatre', name: 'Theatre Arts', codes: ['THEA'], also: 'Drama' },
  ]],
  ['Education', [
    { id: 'adult-education', name: 'Adult Education and Human Resource Studies', codes: ['ADLT', 'HRDE', 'PODE'] },
    { id: 'communication-studies', name: 'Communication Studies', codes: ['COMS'] },
    { id: 'information-studies', name: 'Information Studies', codes: ['INFS'], also: 'Library' },
    { id: 'physical-education', name: 'Physical Education and Sport Studies', codes: ['PESS', 'PESH'], also: 'PE Sports' },
    {
      id: 'teacher-education', name: 'Teacher Education', also: 'BEd',
      codes: ['EDTE', 'UGTE', 'EDAR', 'EDEN', 'EDFO', 'EDMA', 'EDPE', 'EDSC', 'EDSS', 'TEEG', 'TEEN', 'TEFR', 'TEJS', 'TEPH', 'TESC', 'TESP', 'TESS', 'TEUP'],
    },
  ]],
  ['Health Sciences', [
    {
      id: 'allied-health', name: 'School of Biomedical and Allied Health Sciences', codes: ['BAHS', 'MLAB', 'PSTR', 'RDGY', 'RETR'],
      also: 'Medical Laboratory Physiotherapy Radiography Respiratory Therapy Dietetics SBAHS',
    },
    { id: 'nursing', name: 'School of Nursing and Midwifery', codes: ['NURS', 'MIDW', 'GNUR', 'MNUR', 'PAED', 'PHNR'] },
    { id: 'pharmacy', name: 'School of Pharmacy', codes: ['PHMD'], also: 'PharmD' },
  ]],
].map(([school, departments]) => ({ school, departments }));
