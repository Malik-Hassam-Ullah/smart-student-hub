const RESOURCE_CATEGORIES = [
  {
    slug: 'solved-assignments',
    name: 'Solved Assignments',
    name_ur: 'حل شدہ اسائنمنٹس',
    description: 'Free solved assignments for Autumn and Spring semesters across Matric, FA, BA, ADE, B.Ed, BS, and Master programs.',
    icon: 'file-text',
  },
  {
    slug: 'books-key-books',
    name: 'Books and Key Books',
    name_ur: 'کتب اور کی بکس',
    description: 'Official textbooks, course books, and solved key books in readable PDF format.',
    icon: 'book-open',
  },
  {
    slug: 'past-papers',
    name: 'Past Papers',
    name_ur: 'سابقہ پرچہ جات',
    description: 'Previous years exam question papers, guess papers, and model papers.',
    icon: 'clipboard',
  },
  {
    slug: 'video-lectures',
    name: 'Video / Slides Lectures',
    name_ur: 'ویڈیو اور سلائیڈ لیکچرز',
    description: 'Recorded video lectures, YouTube topic explanations, and workshop slides.',
    icon: 'video',
  },
  {
    slug: 'lesson-plans',
    name: 'Lesson Plans',
    name_ur: 'سبق کے منصوبے',
    description: '40-minute model lesson plans in English and Urdu for B.Ed and ADE teaching practice.',
    icon: 'layers',
  },
  {
    slug: 'solved-thesis',
    name: 'Solved Thesis and Teaching Practice',
    name_ur: 'حل شدہ تھیسز اور ٹیچنگ پریکٹس',
    description: '8613 research projects, action research thesis samples, and teaching practice portfolios.',
    icon: 'award',
  },
  {
    slug: 'admissions',
    name: 'Admissions',
    name_ur: 'داخلے',
    description: 'Admission schedules, fee structures, prospectus guides, and last dates.',
    icon: 'compass',
  },
  {
    slug: 'results',
    name: 'Results',
    name_ur: 'نتائج',
    description: 'Semester result announcements, CMS checking guides, and transcript instructions.',
    icon: 'check-circle',
  },
  {
    slug: 'application-forms',
    name: 'Application Forms',
    name_ur: 'درخواست فارم',
    description: 'Downloadable forms for degree verification, paper rechecking, migration, and fee challans.',
    icon: 'file-plus',
  },
];

const RESOURCE_CATEGORY_MAP = Object.fromEntries(
  RESOURCE_CATEGORIES.map((c) => [c.slug, c])
);

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB

const ALLOWED_UPLOAD_MIMES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/zip',
  'application/x-zip-compressed',
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

const ALLOWED_EXTENSIONS = new Set([
  '.pdf',
  '.doc',
  '.docx',
  '.ppt',
  '.pptx',
  '.zip',
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
]);

module.exports = {
  RESOURCE_CATEGORIES,
  RESOURCE_CATEGORY_MAP,
  MAX_UPLOAD_BYTES,
  ALLOWED_UPLOAD_MIMES,
  ALLOWED_EXTENSIONS,
};
