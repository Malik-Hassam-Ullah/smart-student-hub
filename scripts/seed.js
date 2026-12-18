const { isSupabaseConfigured } = require('../src/config/env');
const { getSupabaseAdmin } = require('../src/config/supabase');
const { RESOURCE_CATEGORIES } = require('../src/config/constants');
const { DEFAULT_SETTINGS, DEFAULT_MENUS } = require('../src/services/settings');

async function runSeed(client) {
  if (!client && !isSupabaseConfigured()) {
    console.error('❌ Supabase is not configured. Copy .env.example to .env and fill in your Supabase keys first.');
    process.exit(1);
  }

  const admin = client || getSupabaseAdmin();
  console.log('🌱 Seeding Study Hub database...');

  // 1. Categories
  const categoryRows = [
    ...RESOURCE_CATEGORIES.map((c, idx) => ({
      type: 'resource',
      name: c.name,
      slug: c.slug,
      description: c.description,
      icon: c.icon,
      sort_order: idx + 1,
    })),
    { type: 'blog', name: 'Study Guides', slug: 'study-guides', description: 'Exam strategies and assignment guides.', icon: 'book', sort_order: 1 },
    { type: 'blog', name: 'University Updates', slug: 'university-updates', description: 'Workshops, admissions, and schedule updates.', icon: 'bell', sort_order: 2 },
    { type: 'blog', name: 'Teaching Practice', slug: 'teaching-practice', description: 'Lesson planning and B.Ed research advice.', icon: 'edit', sort_order: 3 },
  ];

  const { data: cats, error: catErr } = await admin
    .from('categories')
    .upsert(categoryRows, { onConflict: 'type,slug' })
    .select('*');
  if (catErr) throw catErr;
  const blogCatMap = Object.fromEntries((cats || []).filter((c) => c.type === 'blog').map((c) => [c.slug, c.id]));
  const resCatMap = Object.fromEntries((cats || []).filter((c) => c.type === 'resource').map((c) => [c.slug, c.id]));

  // 2. Programs
  const programRows = [
    { name: 'Matric (SSC)', slug: 'matric', level: 'Secondary', sort_order: 1 },
    { name: 'FA / I.Com (HSSC)', slug: 'fa-icom', level: 'Intermediate', sort_order: 2 },
    { name: 'BA / Associate Degree (ADA)', slug: 'ba-ada', level: 'Bachelor', sort_order: 3 },
    { name: 'ADE (Associate Degree in Education)', slug: 'ade', level: 'Associate', sort_order: 4 },
    { name: 'B.Ed (1.5 / 2.5 / 4 Years)', slug: 'bed', level: 'Bachelor', sort_order: 5 },
    { name: 'BS Programs', slug: 'bs', level: 'Bachelor', sort_order: 6 },
    { name: 'MA / M.Ed / MSc', slug: 'ma-med', level: 'Master', sort_order: 7 },
  ];

  const { data: programs, error: progErr } = await admin
    .from('programs')
    .upsert(programRows, { onConflict: 'slug' })
    .select('*');
  if (progErr) throw progErr;
  const progMap = Object.fromEntries((programs || []).map((p) => [p.slug, p.id]));

  // 3. Default Settings
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    const { data: existing } = await admin.from('settings').select('key').eq('key', key).maybeSingle();
    if (!existing) {
      await admin.from('settings').insert({ key, value });
    }
  }

  // 4. Default Menus & Items
  for (const location of ['header', 'footer']) {
    let { data: menu } = await admin.from('menus').select('id').eq('location', location).maybeSingle();
    if (!menu) {
      const { data: inserted } = await admin
        .from('menus')
        .insert({ name: location === 'header' ? 'Main Header Menu' : 'Footer Quick Links', location })
        .select('id')
        .single();
      menu = inserted;
    }
    const { count } = await admin.from('menu_items').select('id', { count: 'exact', head: true }).eq('menu_id', menu.id);
    if (!count) {
      const items = DEFAULT_MENUS[location].map((item, idx) => ({
        menu_id: menu.id,
        label: item.label,
        url: item.url,
        target: item.target || '_self',
        sort_order: idx,
      }));
      await admin.from('menu_items').insert(items);
    }
  }

  // 5. Static Pages
  const staticPages = [
    {
      title: 'About Study Hub',
      slug: 'about',
      content: '<p><strong>Study Hub</strong> is an independent, free academic resource portal designed for university and distance-learning students across Pakistan. Our goal is to make solved assignments, books, past papers, lesson plans, and workshop quiz practice accessible to every learner at zero cost.</p>',
      meta_title: 'About Study Hub',
      meta_description: 'About Study Hub — free educational platform for Pakistani students.',
      status: 'published',
    },
    {
      title: 'Privacy Policy',
      slug: 'privacy-policy',
      content: '<p>We respect student privacy. Account emails are used solely for authentication, quiz score tracking, and optional notifications. We never sell or share student personal data with third parties.</p>',
      meta_title: 'Privacy Policy — Study Hub',
      meta_description: 'Privacy policy for Study Hub users.',
      status: 'published',
    },
    {
      title: 'Terms of Use',
      slug: 'terms',
      content: '<p>All study guides, solved assignments, and practice quizzes on Study Hub are provided for educational reference and exam preparation. Students are encouraged to write answers in their own words.</p>',
      meta_title: 'Terms of Use — Study Hub',
      meta_description: 'Terms and conditions for using Study Hub.',
      status: 'published',
    },
  ];
  await admin.from('pages').upsert(staticPages, { onConflict: 'slug' });

  // 6. 10 Sample Resources (covering all 9 categories + Urdu sample)
  const resources = [
    {
      category: 'solved-assignments',
      category_id: resCatMap['solved-assignments'] || null,
      title: '8601 General Methods of Teaching — Solved Assignment 1 (Autumn 2025)',
      slug: '8601-general-methods-teaching-solved-assignment-1-autumn-2025',
      program_id: progMap.bed || null,
      course_code: '8601',
      semester: 'Autumn 2025',
      level: 'Bachelor',
      description: '<p>Complete, well-formatted solved assignment No. 1 for B.Ed course code <strong>8601 (General Methods of Teaching)</strong> with clear headings and references.</p>',
      file_url: 'https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf',
      downloads: 145,
      views: 420,
      status: 'published',
    },
    {
      category: 'solved-assignments',
      category_id: resCatMap['solved-assignments'] || null,
      title: '417 Pak Studies (مطالعہ پاکستان) Solved Assignment 1 — BA/ADA',
      slug: '417-pak-studies-urdu-solved-assignment-1-ba',
      program_id: progMap['ba-ada'] || null,
      course_code: '417',
      semester: 'Autumn 2025',
      level: 'Bachelor',
      description: '<p dir="rtl" lang="ur">بی اے / اے ڈی اے کورس کوڈ 417 مطالعہ پاکستان کی مکمل حل شدہ اسائنمنٹ نمبر 1۔ طلبہ اس سے رہنمائی حاصل کر کے اپنی اسائنمنٹ خوشخط تحریر کر سکتے ہیں۔</p>',
      file_url: 'https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf',
      downloads: 98,
      views: 310,
      status: 'published',
    },
    {
      category: 'books-key-books',
      category_id: resCatMap['books-key-books'] || null,
      title: '8602 Educational Assessment & Evaluation — Textbook & Key Book PDF',
      slug: '8602-educational-assessment-evaluation-book-pdf',
      program_id: progMap.bed || null,
      course_code: '8602',
      semester: 'Spring 2025',
      level: 'Bachelor',
      description: '<p>Full unit-wise textbook and solved chapter exercises for 8602 Educational Assessment and Evaluation.</p>',
      file_url: 'https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf',
      downloads: 210,
      views: 640,
      status: 'published',
    },
    {
      category: 'past-papers',
      category_id: resCatMap['past-papers'] || null,
      title: '1423 Compulsory English I — 5 Years Solved Past Papers',
      slug: '1423-compulsory-english-1-past-papers-ba',
      program_id: progMap['ba-ada'] || null,
      course_code: '1423',
      semester: 'Spring 2025',
      level: 'Bachelor',
      description: '<p>Collection of previous five semester final exam question papers for 1423 English I with grammar notes.</p>',
      file_url: 'https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf',
      downloads: 320,
      views: 890,
      status: 'published',
    },
    {
      category: 'video-lectures',
      category_id: resCatMap['video-lectures'] || null,
      title: '8604 Research Methods in Education — Workshop Overview Lecture',
      slug: '8604-research-methods-video-lecture',
      program_id: progMap.bed || null,
      course_code: '8604',
      semester: 'Autumn 2025',
      level: 'Bachelor',
      description: '<p>Video walkthrough covering qualitative vs quantitative educational research designs and sampling techniques for 8604.</p>',
      video_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      downloads: 74,
      views: 512,
      status: 'published',
    },
    {
      category: 'lesson-plans',
      category_id: resCatMap['lesson-plans'] || null,
      title: '40 Model Lesson Plans Pack (English, Science & Urdu) — B.Ed 8608',
      slug: '40-model-lesson-plans-bed-8608',
      program_id: progMap.bed || null,
      course_code: '8608',
      semester: 'Autumn 2025',
      level: 'Bachelor',
      description: '<p>Ready-to-use 40-minute lesson plans following SLOs, AV aids, presentation, evaluation, and homework structure.</p>',
      file_url: 'https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf',
      downloads: 405,
      views: 1120,
      status: 'published',
    },
    {
      category: 'solved-thesis',
      category_id: resCatMap['solved-thesis'] || null,
      title: '8613 Action Research Project Complete Manual & Sample Topics',
      slug: '8613-action-research-project-manual-topics',
      program_id: progMap.bed || null,
      course_code: '8613',
      semester: 'Spring 2025',
      level: 'Bachelor',
      description: '<p>Step-by-step guide to writing your 8613 Action Research Project: title selection, literature review, pre-test/post-test analysis, and APA citations.</p>',
      file_url: 'https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf',
      downloads: 289,
      views: 910,
      status: 'published',
    },
    {
      category: 'admissions',
      category_id: resCatMap['admissions'] || null,
      title: 'Autumn & Spring Admissions Guide — Programs, Fee & Eligibility',
      slug: 'admissions-guide-programs-fee-eligibility',
      program_id: progMap['fa-icom'] || null,
      course_code: 'ADM-2025',
      semester: 'Autumn 2025',
      level: 'All Levels',
      description: '<p>Complete checklist for online admission portal registration, challan generation, document attestation, and merit/open programs.</p>',
      file_url: 'https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf',
      downloads: 162,
      views: 540,
      status: 'published',
    },
    {
      category: 'results',
      category_id: resCatMap['results'] || null,
      title: 'How to Check Semester Results & Download Unofficial DMC on CMS',
      slug: 'how-to-check-semester-results-cms-guide',
      program_id: progMap.bs || null,
      course_code: 'RES-CMS',
      semester: 'Spring 2025',
      level: 'All Levels',
      description: '<p>Visual walkthrough of logging into the CMS student portal, viewing final exam grades, and checking assignment marks.</p>',
      file_url: 'https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf',
      downloads: 134,
      views: 490,
      status: 'published',
    },
    {
      category: 'application-forms',
      category_id: resCatMap['application-forms'] || null,
      title: 'Degree Verification & Paper Rechecking Application Form PDF',
      slug: 'degree-verification-rechecking-application-form',
      program_id: progMap['ma-med'] || null,
      course_code: 'FORM-01',
      semester: 'Autumn 2025',
      level: 'All Levels',
      description: '<p>Official printable application form with instructions for urgent/normal degree issuance, transcript correction, and paper rechecking.</p>',
      file_url: 'https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf',
      downloads: 187,
      views: 615,
      status: 'published',
    },
  ];
  await admin.from('resources').upsert(resources, { onConflict: 'slug' });

  // 7. 2 Quizzes with 10 Questions Each
  const quizDefinitions = [
    {
      quiz: {
        title: '8601 General Methods of Teaching — Solved Workshop Quiz',
        slug: '8601-general-methods-teaching-workshop-quiz',
        course_code: '8601',
        program_id: progMap.bed || null,
        description: 'Practice 10 core workshop MCQs covering teaching strategies, taxonomy, lesson planning, and classroom management for 8601.',
        time_limit_min: 15,
        pass_percent: 50,
        status: 'published',
      },
      questions: [
        { question: 'Which domain of Bloom’s Taxonomy focuses on intellectual skills and knowledge?', option_a: 'Cognitive domain', option_b: 'Affective domain', option_c: 'Psychomotor domain', option_d: 'Social domain', correct: 'a', explanation: 'The cognitive domain deals with recall, comprehension, application, analysis, synthesis, and evaluation.' },
        { question: 'What does "SLO" stand for in lesson planning?', option_a: 'Standard Learning Outline', option_b: 'Student Learning Outcome', option_c: 'Structured Lesson Objective', option_d: 'School Learning Order', correct: 'b', explanation: 'SLOs define what students should know or be able to do by the end of a lesson.' },
        { question: 'Which teaching method is strictly student-centered and encourages discovery?', option_a: 'Lecture method', option_b: 'Inquiry-based learning', option_c: 'Dictation method', option_d: 'Rote memorization', correct: 'b', explanation: 'Inquiry-based learning places students at the center by asking questions and investigating solutions.' },
        { question: 'Formative assessment is primarily conducted:', option_a: 'Only at the end of a degree', option_b: 'During instruction to improve learning', option_c: 'For issuing certificates only', option_d: 'Before student admission', correct: 'b', explanation: 'Formative assessment provides ongoing feedback during teaching so gaps can be addressed immediately.' },
        { question: 'Wait-time after asking a question in class usually:', option_a: 'Reduces student participation', option_b: 'Improves the quality and length of student responses', option_c: 'Wastes instructional time completely', option_d: 'Is discouraged in modern pedagogy', correct: 'b', explanation: 'Giving 3–5 seconds of wait time helps students think critically before answering.' },
        { question: 'Which visual aid is best for showing trends over time?', option_a: 'Line graph', option_b: 'Flashcard', option_c: 'Dictionary', option_d: 'Chalk duster', correct: 'a', explanation: 'Line graphs clearly display continuous changes and trends across time intervals.' },
        { question: 'Micro-teaching typically focuses on:', option_a: 'Teaching 500 students in an auditorium', option_b: 'Practicing one specific teaching skill in a short 5–10 minute session', option_c: 'Grading annual board exams', option_d: 'School budgeting', correct: 'b', explanation: 'Micro-teaching scales down class size and time so trainee teachers can master individual skills.' },
        { question: 'In Cooperative Learning (Jigsaw method), students:', option_a: 'Work completely silently alone', option_b: 'Become experts on one subtopic and teach peers in their group', option_c: 'Copy notes from the board', option_d: 'Only watch videos', correct: 'b', explanation: 'Jigsaw fosters positive interdependence by making each member responsible for teaching a piece.' },
        { question: 'A lesson plan’s "Previous Knowledge Test" (PKT) helps the teacher:', option_a: 'Punish latecomers', option_b: 'Connect new concepts to what learners already know', option_c: 'Skip the main topic', option_d: 'Assign final grades', correct: 'b', explanation: 'Activating prior knowledge builds a bridge to new learning.' },
        { question: 'Which of the following is an example of intrinsic motivation?', option_a: 'Cash prize', option_b: 'Curiosity and personal satisfaction in mastering a skill', option_c: 'Fear of detention', option_d: 'Extra bonus marks', correct: 'b', explanation: 'Intrinsic motivation comes from internal interest and enjoyment rather than external rewards.' },
      ],
    },
    {
      quiz: {
        title: '8604 Research Methods in Education — Solved Workshop Quiz',
        slug: '8604-research-methods-education-workshop-quiz',
        course_code: '8604',
        program_id: progMap.bed || null,
        description: 'Test your preparation on educational research types, sampling, hypotheses, reliability, and validity for course 8604.',
        time_limit_min: 15,
        pass_percent: 50,
        status: 'published',
      },
      questions: [
        { question: 'Action research in schools is mainly conducted to:', option_a: 'Build universal physics laws', option_b: 'Solve an immediate local classroom or school problem', option_c: 'Publish a novel', option_d: 'Replace all textbooks', correct: 'b', explanation: 'Action research helps teachers systematically improve their own classroom practice.' },
        { question: 'Which variable is manipulated by the researcher in an experiment?', option_a: 'Dependent variable', option_b: 'Independent variable', option_c: 'Extraneous variable', option_d: 'Constant variable', correct: 'b', explanation: 'The independent variable is the cause/intervention controlled by the researcher.' },
        { question: 'If a test produces consistent scores every time it is repeated under similar conditions, it has high:', option_a: 'Bias', option_b: 'Reliability', option_c: 'Ambiguity', option_d: 'Complexity', correct: 'b', explanation: 'Reliability refers to consistency and stability of measurement.' },
        { question: 'A sampling technique where every member of the population has an equal chance of selection is:', option_a: 'Convenience sampling', option_b: 'Simple random sampling', option_c: 'Purposive sampling', option_d: 'Snowball sampling', correct: 'b', explanation: 'Simple random sampling gives every population unit an equal, independent probability.' },
        { question: 'A null hypothesis (H0) generally states that:', option_a: 'There is a huge positive difference', option_b: 'There is no significant difference or relationship between variables', option_c: 'The research failed', option_d: 'Data cannot be collected', correct: 'b', explanation: 'Statistical tests evaluate evidence against the null hypothesis of no effect.' },
        { question: 'Which research approach relies primarily on interviews, observations, and rich textual themes?', option_a: 'Qualitative research', option_b: 'Experimental physics', option_c: 'Correlational arithmetic', option_d: 'Meta-regression only', correct: 'a', explanation: 'Qualitative research explores meanings, experiences, and context through non-numerical data.' },
        { question: 'APA style is commonly used in education for:', option_a: 'Formatting citations and references', option_b: 'Drawing circuit diagrams', option_c: 'Calculating attendance fees', option_d: 'Printing admit cards', correct: 'a', explanation: 'American Psychological Association (APA) style standardizes academic citing.' },
        { question: 'Validity of a research instrument asks whether:', option_a: 'It is printed in color', option_b: 'It actually measures what it intends to measure', option_c: 'It is expensive to buy', option_d: 'It has at least 100 pages', correct: 'b', explanation: 'Validity ensures the scores accurately represent the target construct.' },
        { question: 'In a questionnaire, a 5-point Likert scale typically measures:', option_a: 'Attitudes or levels of agreement', option_b: 'Body weight', option_c: 'Exam roll numbers', option_d: 'Classroom area', correct: 'a', explanation: 'Likert scales capture degrees of agreement from Strongly Disagree to Strongly Agree.' },
        { question: 'Informed consent in research ethics means:', option_a: 'Forcing students to fill surveys', option_b: 'Participants understand the study purpose and join voluntarily', option_c: 'Sharing private names publicly', option_d: 'Changing answers after collection', correct: 'b', explanation: 'Ethical research requires voluntary participation with clear disclosure.' },
      ],
    },
  ];

  for (const def of quizDefinitions) {
    const { data: existingQuiz } = await admin.from('quizzes').select('id').eq('slug', def.quiz.slug).maybeSingle();
    let quizId = existingQuiz?.id;
    if (!quizId) {
      const { data: created, error } = await admin.from('quizzes').insert(def.quiz).select('id').single();
      if (error) throw error;
      quizId = created.id;
    }
    const { count } = await admin.from('questions').select('id', { count: 'exact', head: true }).eq('quiz_id', quizId);
    if (!count) {
      const qRows = def.questions.map((q, idx) => ({ ...q, quiz_id: quizId, sort_order: idx }));
      const { error: qErr } = await admin.from('questions').insert(qRows);
      if (qErr) throw qErr;
    }
  }

  // 8. 3 Sample Blog Posts
  const blogPosts = [
    {
      title: 'How to Write High-Scoring Handwritten & Typed Assignments',
      slug: 'how-to-write-high-scoring-assignments',
      excerpt: 'Learn formatting tips, title page setup, proper referencing, and tutor submission deadlines.',
      content: '<p>Writing clean, structured assignments is one of the easiest ways to boost your final semester percentage. Always start with a clear cover page showing your Student ID, Course Code, Assignment Number, and Semester.</p><h3>Key Tips</h3><ul><li>Use clear headings and bullet points for readability.</li><li>Cite textbook units and authentic references.</li><li>Upload PDFs below the portal size limit ahead of the deadline.</li></ul>',
      category_id: blogCatMap['study-guides'] || null,
      tags: ['assignments', 'study-tips', 'bed'],
      status: 'published',
      meta_title: 'How to Write High-Scoring Assignments — Study Hub',
      meta_description: 'Step-by-step guide to formatting and submitting university assignments on time.',
    },
    {
      title: 'Complete Guide to Attending Online LMS Workshops & Quizzes',
      slug: 'complete-guide-online-lms-workshops-quizzes',
      excerpt: 'Everything you need to know about logging into LMS, tracking attendance, and passing end-of-workshop quizzes.',
      content: '<p>Online workshops carry mandatory attendance and an end-of-workshop MCQ quiz. Log in 10 minutes before your scheduled slot, verify your audio/network, and revise unit summaries using our free <a href="/quizzes">Workshop Quizzes</a> section.</p>',
      category_id: blogCatMap['university-updates'] || null,
      tags: ['workshops', 'lms', 'quizzes'],
      status: 'published',
      meta_title: 'Online LMS Workshop & Quiz Guide — Study Hub',
      meta_description: 'Practical tips for attending online workshops and scoring well on workshop MCQs.',
    },
    {
      title: 'بی ایڈ ٹیچنگ پریکٹس (8607 / 8608) اور لیسن پلان بنانے کا مکمل طریقہ',
      slug: 'bed-teaching-practice-lesson-plan-urdu-guide',
      excerpt: 'ٹیچنگ پریکٹس کے دوران 40 منٹ کے ماڈل لیسن پلان اور پورٹ فولیو تیار کرنے کے لیے اردو رہنمائی۔',
      content: '<div dir="rtl" lang="ur"><p>بی ایڈ کے طلبہ کے لیے ٹیچنگ پریکٹس (8607 اور 8608) انتہائی اہم مرحلہ ہے۔ ہر سبق کے منصوبے میں تدریسی مقاصد، معاون اشیاء، سابقہ واقفیت کا جائزہ، پیشکش اور ہوم ورک شامل ہونا ضروری ہے۔</p><p>ہمارے <a href="/resources/lesson-plans">لیسن پلان سیکشن</a> سے مفت نمونے ڈاؤن لوڈ کریں۔</p></div>',
      category_id: blogCatMap['teaching-practice'] || null,
      tags: ['teaching-practice', 'lesson-plans', 'urdu'],
      status: 'published',
      meta_title: 'B.Ed Teaching Practice & Lesson Plan Guide in Urdu',
      meta_description: 'Urdu guide for B.Ed 8607 and 8608 teaching practice and 40-minute lesson plans.',
    },
  ];
  await admin.from('posts').upsert(blogPosts, { onConflict: 'slug' });

  console.log('✅ Seed complete! Categories, programs, 10 resources, 2 quizzes (20 questions), 3 blog posts, pages, menus & settings are ready.');
}

module.exports = { runSeed };
if (require.main === module) runSeed().catch((err) => {
  console.error('❌ Seed failed:', err);
  process.exit(1);
});
